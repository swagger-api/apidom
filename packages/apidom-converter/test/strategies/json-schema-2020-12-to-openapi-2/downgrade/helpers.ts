import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import Ajv2020Module from 'ajv/dist/2020.js';
import AjvDraft04Module from 'ajv-draft-04';
import { BooleanElement, ObjectElement, toValue } from '@swagger-api/apidom-core';

import downgradeSchema, {
  createWarnings,
} from '../../../../src/strategies/json-schema-downgrade/index.ts';
import openAPI2Profile from '../../../../src/strategies/json-schema-2020-12-to-openapi-2/profile.ts';
import { VALUE_POOL } from '../../json-schema-2020-12-to-openapi-3-0/downgrade/helpers.ts';

export { VALUE_POOL };

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const defaultExport = (module: any) => module.default ?? module;
const Ajv2020 = defaultExport(Ajv2020Module);
const AjvDraft04 = defaultExport(AjvDraft04Module);

const compile2020 = (schema: unknown) =>
  new Ajv2020({ strict: false, validateFormats: false }).compile(schema as object);
const compileDraft04 = (schema: unknown) =>
  new AjvDraft04({ strict: false, validateFormats: false }).compile(schema as object);

/**
 * The Schema Object definition of the official OpenAPI 2.0 schema.
 */
const oasSchema = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'oas-2.0-schema.json'), 'utf8'),
);
const oasAjv = new AjvDraft04({ strict: false, validateFormats: false });
oasAjv.addSchema(oasSchema);
const validateSchemaObject = oasAjv.getSchema(`${oasSchema.id}/definitions/schema`)!;

export const assertValidSchemaObject = (schema: unknown): void => {
  const valid = validateSchemaObject(schema);
  assert.isTrue(
    valid,
    `not a valid OpenAPI 2.0 Schema Object: ${JSON.stringify(validateSchemaObject.errors)}`,
  );
};

/**
 * Converts a schema with the OpenAPI 2.0 profile and checks the output against the official
 * OpenAPI 2.0 schema.
 */
export const downgrade = (input: unknown) => {
  const warnings = createWarnings();
  const element =
    typeof input === 'boolean'
      ? new BooleanElement(input)
      : new ObjectElement(input as Record<string, unknown>);
  const output = toValue(downgradeSchema(element, warnings, openAPI2Profile));
  assertValidSchemaObject(output);

  return { output, warnings: warnings.annotations };
};

export const codes = (warnings: any[]) => warnings.map((w) => toValue(w.attributes.get('code')));

/**
 * Asserts that the output accepts exactly the values the input accepts, except `null` where the
 * input accepts it and the output only allows it through `x-nullable`, which validators ignore.
 */
export const assertSameMeaning = (
  input: unknown,
  output: unknown,
  { nullThroughExtension = false } = {},
): void => {
  const validateInput = compile2020(input);
  const validateOutput = compileDraft04(output);
  const differences = VALUE_POOL.filter(
    (value) =>
      !(nullThroughExtension && value === null) && validateInput(value) !== validateOutput(value),
  );

  assert.deepEqual(differences, [], 'input and output accept different values');
};

/**
 * Asserts that the output accepts every value the input accepts (it may accept more).
 */
export const assertNeverStricter = (input: unknown, output: unknown): void => {
  const validateInput = compile2020(input);
  const validateOutput = compileDraft04(output);
  const rejected = VALUE_POOL.filter((value) => validateInput(value) && !validateOutput(value));

  assert.deepEqual(rejected, [], 'output rejects values the input accepts');
};

/**
 * Asserts a lossless rewrite: the exact output, the same meaning, and no warnings.
 */
export const assertLosslessRule = (input: unknown, expected: unknown): void => {
  const { output, warnings } = downgrade(input);

  assert.deepEqual(output, expected);
  assertSameMeaning(input, output);
  assert.lengthOf(warnings, 0);
};
