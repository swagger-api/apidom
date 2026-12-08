import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import AjvDraft04Module from 'ajv-draft-04';
import { ObjectElement, toValue } from '@swagger-api/apidom-core';
import { mediaTypes as openAPI2MediaTypes } from '@swagger-api/apidom-ns-openapi-2';

import convert from '../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(__dirname, 'fixtures');
const e2e = path.join(fixtures, 'e2e');
const shared = path.join(__dirname, '..', 'json-schema-2020-12-to-openapi-3-0', 'fixtures', 'e2e');
const target = openAPI2MediaTypes.findBy('2.0', 'json');

const AjvDraft04 = (AjvDraft04Module as any).default ?? AjvDraft04Module;
const oasSchema = JSON.parse(fs.readFileSync(path.join(fixtures, 'oas-2.0-schema.json'), 'utf8'));
const validateOAS = new AjvDraft04({ strict: false, validateFormats: false }).compile(oasSchema);

/**
 * Keywords that must not be left next to a `$ref`, which OpenAPI 2.0 ignores.
 */
const VALIDATION_KEYWORDS = new Set([
  'type',
  'enum',
  'properties',
  'items',
  'allOf',
  'required',
  'additionalProperties',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
]);

/**
 * Fields that OpenAPI 2.0 tools reject in a Schema Object, as ApiDOM's OpenAPI 2.0 lint does.
 */
const LINT_ERRORS = (schema: Record<string, unknown>): string[] => [
  ...(Array.isArray(schema.type) ? ['type must be a string'] : []),
  ...(schema.type === 'null' ? ['type "null"'] : []),
  ...(Array.isArray(schema.items) ? ['items must be an object'] : []),
  ...(schema.type === 'array' && schema.items === undefined && schema.$ref === undefined
    ? ['array without items']
    : []),
];

const pointerTarget = (document: any, ref: string): unknown =>
  ref
    .slice(2)
    .split('/')
    .filter((token) => token !== '')
    .map((token) => decodeURIComponent(token).replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce(
      (current: any, token) => (current === undefined ? undefined : current[token]),
      document,
    );

/**
 * Asserts the conversion invariants on a converted document: valid against the official OpenAPI
 * 2.0 schema, free of the Schema Object constructs ApiDOM's 2.0 lint rejects, every internal
 * `$ref` resolves, no `$ref` keeps validation siblings, and no external `$ref` is left apart from
 * `cycleRefs` (references written by a circular replacer).
 */
const assertConverted = (document: any, cycleRefs: ReadonlySet<string> = new Set()): void => {
  const valid = validateOAS(document);
  assert.isTrue(valid, JSON.stringify(validateOAS.errors?.slice(0, 5)));

  const visitSchema = (schema: unknown, location: string): void => {
    if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return;
    const object = schema as Record<string, unknown>;
    assert.deepEqual(LINT_ERRORS(object), [], location);
    ['properties'].forEach((keyword) => {
      const map = object[keyword];
      if (map !== null && typeof map === 'object') {
        Object.entries(map).forEach(([name, sub]) =>
          visitSchema(sub, `${location}/${keyword}/${name}`),
        );
      }
    });
    ['items', 'additionalProperties'].forEach((keyword) =>
      visitSchema(object[keyword], `${location}/${keyword}`),
    );
    if (Array.isArray(object.allOf)) {
      object.allOf.forEach((sub, index) => visitSchema(sub, `${location}/allOf/${index}`));
    }
  };

  const visit = (value: unknown, location: string, key?: string) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${location}/${index}`));
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const object = value as Record<string, unknown>;
    if (key === 'schema' || location.match(/^#\/definitions\/[^/]+$/))
      visitSchema(object, location);
    if (typeof object.$ref === 'string') {
      if (object.$ref.startsWith('#')) {
        assert.isDefined(pointerTarget(document, object.$ref), `${location}: ${object.$ref}`);
      } else {
        assert.isTrue(cycleRefs.has(object.$ref), `${location}: external ${object.$ref}`);
      }
      const siblings = Object.keys(object).filter((name) => VALIDATION_KEYWORDS.has(name));
      assert.deepEqual(siblings, [], `${location}: $ref with validation siblings`);
    }
    Object.entries(object).forEach(([name, item]) => visit(item, `${location}/${name}`, name));
  };
  visit(document, '#');
};

const swaggerClientReplacer =
  (written: Set<string> = new Set()) =>
  (refElement: any) => {
    const ref = String(toValue(refElement.meta.get('$ref')));
    const uri = String(toValue(refElement.meta.get('uri')));
    const hashIndex = ref.indexOf('#');
    const $ref = hashIndex === -1 ? uri : `${uri}${ref.slice(hashIndex)}`;
    written.add($ref);
    return new ObjectElement({ $ref });
  };

const convertFile = async (file: string, options: Record<string, unknown> = {}) => {
  const result: any = await convert(file, { convert: { targetMediaType: target }, ...options });
  return { document: toValue(result.api) as any, result };
};

const assertIdempotent = async (document: unknown): Promise<void> => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'apidom-converter-'));
  const file = path.join(directory, 'converted.json');
  fs.writeFileSync(file, JSON.stringify(document));
  try {
    const again = await convertFile(file);
    assert.deepEqual(again.document, document);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
};

describe('converter', function () {
  context('strategies', function () {
    context('json-schema-2020-12-to-openapi-2', function () {
      context('end to end', function () {
        context(
          'given an OpenAPI 2.0 Petstore referencing a JSON Schema 2020-12 file',
          function () {
            specify(
              'should produce a valid, fully converted OpenAPI 2.0 document',
              async function () {
                const cycleRefs = new Set<string>();
                const { document } = await convertFile(path.join(e2e, 'petstore.yaml'), {
                  dereference: {
                    circular: 'replace',
                    circularReplacer: swaggerClientReplacer(cycleRefs),
                  },
                });

                assertConverted(document, cycleRefs);
                assert.strictEqual(document.swagger, '2.0');
                assert.deepEqual(document.definitions.Category.properties.id, {
                  type: 'integer',
                  format: 'int64',
                  example: 1,
                });
                assert.notInclude(
                  JSON.stringify(document),
                  'json-schema-2020-12.yaml#/$defs/Category',
                );
                assert.deepEqual(
                  [...cycleRefs].map((ref) => path.relative(shared, ref)),
                  ['json-schema-2020-12.yaml#/$defs/TreeNode'],
                );
              },
            );
          },
        );

        context('given a Draft 4 file with keywords OpenAPI 2.0 forbids', function () {
          specify('should produce a valid OpenAPI 2.0 document', async function () {
            const { document } = await convertFile(path.join(e2e, 'draft4-entry.json'));
            const legacy = document.definitions.Legacy;

            assertConverted(document);
            assert.deepEqual(legacy.properties.kind, { type: 'string', 'x-nullable': true });
            assert.deepEqual(legacy.properties.nothing, { enum: [null], 'x-nullable': true });
            assert.property(legacy, 'x-conversion-patternProperties');
            assert.property(legacy, 'x-conversion-definitions');
            assert.property(legacy, 'x-conversion-dependencies');
            assert.property(legacy.properties.tuple, 'x-conversion-items');
            assert.notProperty(legacy, 'id');
            await assertIdempotent(document);
          });
        });

        context('given external Path Item, Parameter and schema references', function () {
          specify('should inline them and convert their schemas', async function () {
            const { document } = await convertFile(path.join(e2e, 'objects-entry.yaml'));
            const items = document.paths['/items'].get.responses['200'].schema;
            const body = document.paths['/search'].get.parameters[0].schema;

            assertConverted(document);
            assert.deepEqual(items.items, { type: 'string', example: 'a', 'x-nullable': true });
            assert.deepEqual(body.properties.limit, {
              type: 'integer',
              minimum: 0,
              exclusiveMinimum: true,
              enum: [10],
            });
            assert.property(body.properties.mode, 'x-conversion-anyOf');
            assert.property(
              document.paths['/search'].get.responses['200'].schema,
              'x-conversion-oneOf',
            );
            await assertIdempotent(document);
          });
        });

        context('invariant check', function () {
          specify('should reject an unconverted document', function () {
            const unconverted = {
              swagger: '2.0',
              info: { title: 'x', version: '1' },
              paths: {},
              definitions: { A: { anyOf: [{}] }, B: { $ref: '#/missing' } },
            };

            assert.throws(() => assertConverted(unconverted));
          });

          specify('should reject constructs ApiDOM reports as errors', function () {
            const document = {
              swagger: '2.0',
              info: { title: 'x', version: '1' },
              paths: {},
              definitions: { A: { type: ['string', 'null'] } },
            };

            assert.isTrue(validateOAS(document));
            assert.throws(() => assertConverted(document));
          });
        });
      });
    });
  });
});
