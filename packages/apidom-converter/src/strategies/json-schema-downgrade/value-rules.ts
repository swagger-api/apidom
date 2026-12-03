import {
  ArrayElement,
  BooleanElement,
  Element,
  ObjectElement,
  cloneDeep,
  isArrayElement,
  isBooleanElement,
  isNullElement,
  isNumberElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

import { IDENTIFIER_KEYWORDS } from './keywords.ts';
import { subschemaPositions } from './walk.ts';
import type { TargetProfile } from './profile.ts';
import type { Warnings } from './warnings.ts';

/**
 * Converts a boolean schema into an equivalent object schema. The metadata is kept, as it holds
 * the references that point at the schema.
 */
export const booleanSchemaToObject = (
  element: BooleanElement,
  profile: TargetProfile,
): ObjectElement => {
  const schema = new ObjectElement({}, cloneDeep(element.meta), cloneDeep(element.attributes));
  if (!toValue(element)) profile.rejectAll(schema);
  return schema;
};

/**
 * Appends schemas to `allOf`, creating it when missing.
 */
export const appendAllOf = (schema: ObjectElement, ...items: Element[]): void => {
  const allOf = schema.get('allOf');
  if (isArrayElement(allOf)) {
    items.forEach((item) => allOf.push(item));
  } else {
    schema.set('allOf', new ArrayElement(items));
  }
};

/**
 * Adds a keyword the rules introduce. When the schema already has that keyword, the new one is
 * wrapped in `allOf` so both keep applying.
 */
export const addKeyword = (schema: ObjectElement, keyword: string, value: Element): void => {
  if (schema.hasKey(keyword)) {
    appendAllOf(schema, new ObjectElement({ [keyword]: value }));
  } else {
    schema.set(keyword, value);
  }
};

export const convertBooleanSubschemas = (schema: ObjectElement, profile: TargetProfile): void => {
  subschemaPositions(schema)
    .filter((position) => position.keyword !== 'additionalProperties')
    .forEach((position) => {
      if (isBooleanElement(position.element)) {
        position.replace(booleanSchemaToObject(position.element, profile));
      }
    });
};

const convertExamples = (schema: ObjectElement, warnings: Warnings): void => {
  const examples = schema.get('examples');
  if (examples === undefined) return;
  schema.remove('examples');

  if (!isArrayElement(examples) || examples.length === 0) return;

  const existing = schema.get('example');
  if (existing !== undefined && !existing.equals(toValue(examples.get(0)))) {
    warnings.add(
      existing,
      'example-replaced',
      '"example" was replaced by the first entry of "examples"',
    );
  }
  schema.set('example', cloneDeep(examples.get(0)));
  if (examples.length > 1) {
    warnings.add(
      examples,
      'examples-truncated',
      `"examples" has ${examples.length} entries; only the first was kept as "example"`,
    );
  }
};

/**
 * Whether the schema's own `type`, nullable keyword and `enum` accept `null`.
 */
const allowsNull = (schema: ObjectElement, profile: TargetProfile): boolean => {
  const type = schema.get('type');
  const typeAllowsNull =
    type === undefined ||
    toValue(schema.get(profile.nullableKeyword)) === true ||
    (isStringElement(type) && toValue(type) === 'null') ||
    (isArrayElement(type) && type.content.some((item) => toValue(item) === 'null'));
  const enumElement = schema.get('enum');

  return (
    typeAllowsNull && (!isArrayElement(enumElement) || enumElement.content.some(isNullElement))
  );
};

/**
 * Converts `const`. Returns whether the schema must take the null-only form (`const: null` that
 * the schema's `type` and `enum` allow); a `const: null` they don't allow makes it accept nothing.
 */
const convertConst = (schema: ObjectElement, profile: TargetProfile): boolean => {
  if (!schema.hasKey('const')) return false;
  const value = schema.get('const');
  schema.remove('const');

  if (isNullElement(value)) {
    if (allowsNull(schema, profile)) {
      schema.remove('type');
      return true;
    }
    profile.rejectAll(schema);
    return false;
  }

  addKeyword(schema, 'enum', new ArrayElement([cloneDeep(value)]));
  return false;
};

/**
 * Converts `type`. Returns the schemas created when several types are split (see the profile's
 * `splitTypes`); the type-specific keywords moved into them still need the remaining value rules.
 */
const convertType = (
  schema: ObjectElement,
  nullOnlyFromConst: boolean,
  warnings: Warnings,
  profile: TargetProfile,
): ObjectElement[] => {
  const type = schema.get('type');
  let nullOnly = nullOnlyFromConst;
  let branches: ObjectElement[] = [];

  if (isStringElement(type) && toValue(type) === 'null') {
    nullOnly = true;
  } else if (isArrayElement(type)) {
    const listed = [...new Set(type.toValue() as string[])];
    const others = listed.filter((t) => t !== 'null');
    const hasNull = listed.includes('null');

    if (others.length === 0) {
      nullOnly = true;
    } else if (others.length === 1) {
      schema.set('type', others[0]);
      if (hasNull) profile.setNullable(schema, warnings);
    } else {
      branches = profile.splitTypes(schema, others, hasNull, warnings);
    }
  }

  if (nullOnly) {
    const enumElement = schema.get('enum');
    // an `enum` without `null` leaves a null-only schema no value to accept
    if (isArrayElement(enumElement) && !enumElement.content.some(isNullElement)) {
      schema.remove('type');
      schema.remove('enum');
      profile.rejectAll(schema);
    } else {
      profile.setNullOnly(schema);
    }
  }
  return branches;
};

const removeUnreachableNullFromEnum = (schema: ObjectElement, profile: TargetProfile): void => {
  const enumElement = schema.get('enum');
  if (!isArrayElement(enumElement) || !isStringElement(schema.get('type'))) return;
  if (toValue(schema.get(profile.nullableKeyword)) === true) return;
  if (!enumElement.content.some(isNullElement)) return;

  const kept = enumElement.content.filter((item) => !isNullElement(item));
  if (kept.length === 0) {
    schema.remove('enum');
    profile.rejectAll(schema);
  } else {
    schema.set('enum', new ArrayElement(kept));
  }
};

const convertExclusiveBound = (
  schema: ObjectElement,
  exclusiveKeyword: 'exclusiveMinimum' | 'exclusiveMaximum',
  inclusiveKeyword: 'minimum' | 'maximum',
): void => {
  const exclusive = schema.get(exclusiveKeyword);
  if (!isNumberElement(exclusive)) return;

  const exclusiveValue = toValue(exclusive) as number;
  const inclusive = schema.get(inclusiveKeyword);
  const isInclusiveStricter =
    isNumberElement(inclusive) &&
    (inclusiveKeyword === 'minimum'
      ? (toValue(inclusive) as number) > exclusiveValue
      : (toValue(inclusive) as number) < exclusiveValue);

  if (isInclusiveStricter) {
    schema.remove(exclusiveKeyword);
  } else {
    schema.set(inclusiveKeyword, exclusiveValue);
    schema.set(exclusiveKeyword, true);
  }
};

/**
 * An empty `enum` accepts no value, but OpenAPI 3.0 and 2.0 require at least one item.
 */
const convertEmptyEnum = (schema: ObjectElement, profile: TargetProfile): void => {
  const enumElement = schema.get('enum');
  if (!isArrayElement(enumElement) || enumElement.length > 0) return;
  schema.remove('enum');
  profile.rejectAll(schema);
};

const removeEmptyRequired = (schema: ObjectElement): void => {
  const required = schema.get('required');
  if (isArrayElement(required) && required.length === 0) schema.remove('required');
};

const dropKeywords = (schema: ObjectElement, warnings: Warnings, profile: TargetProfile): void => {
  [...profile.removedKeywords, ...IDENTIFIER_KEYWORDS].forEach((keyword) => {
    if (!schema.hasKey(keyword)) return;
    warnings.add(
      schema.get(keyword),
      'dropped-keyword',
      `"${keyword}" is not supported in ${profile.name} and was removed`,
    );
    schema.remove(keyword);
  });
};

/**
 * Removes the keywords left that the target does not allow in a Schema Object, such as
 * annotations of custom JSON Schema vocabularies (JSON Schema ignores unknown keywords).
 */
const dropUnknownKeywords = (
  schema: ObjectElement,
  warnings: Warnings,
  profile: TargetProfile,
): void => {
  schema
    .keys()
    .map(String)
    .filter(profile.isUnknownKeyword)
    .forEach((keyword) => {
      warnings.add(
        schema.get(keyword),
        'dropped-keyword',
        `"${keyword}" is not supported in ${profile.name} and was removed`,
      );
      schema.remove(keyword);
    });
};

/**
 * Applies the value rules to one schema, in place. Boolean subschemas must already be converted
 * (see `convertBooleanSubschemas`); subschemas themselves are handled separately.
 */
const applyValueRules = (
  schema: ObjectElement,
  warnings: Warnings,
  profile: TargetProfile,
): void => {
  convertExamples(schema, warnings);
  convertEmptyEnum(schema, profile);
  const nullOnlyFromConst = convertConst(schema, profile);
  const branches = convertType(schema, nullOnlyFromConst, warnings, profile);
  removeUnreachableNullFromEnum(schema, profile);
  convertExclusiveBound(schema, 'exclusiveMinimum', 'minimum');
  convertExclusiveBound(schema, 'exclusiveMaximum', 'maximum');
  removeEmptyRequired(schema);
  dropKeywords(schema, warnings, profile);
  dropUnknownKeywords(schema, warnings, profile);
  branches.forEach((branch) => applyValueRules(branch, warnings, profile));
};

export default applyValueRules;
