import { assert } from 'chai';
import { ObjectElement } from '@swagger-api/apidom-core';
import { isJSONReferenceElement, isSchemaElement } from '@swagger-api/apidom-ns-openapi-2';

import downgradeSchema, {
  createWarnings,
  needsDowngrade,
} from '../../../../src/strategies/json-schema-downgrade/index.ts';
import openAPI2Profile from '../../../../src/strategies/json-schema-2020-12-to-openapi-2/profile.ts';
import {
  assertLosslessRule,
  assertNeverStricter,
  assertSameMeaning,
  codes,
  downgrade,
} from './helpers.ts';

const REJECT_ALL = { allOf: [{ type: 'string' }, { type: 'number' }] };

describe('converter', function () {
  context('strategies', function () {
    context('json-schema-2020-12-to-openapi-2', function () {
      context('detection', function () {
        const detect = (schema: Record<string, unknown>) =>
          needsDowngrade(new ObjectElement(schema), openAPI2Profile);

        specify('should leave a valid OpenAPI 2.0 Schema Object alone', function () {
          assert.isFalse(
            detect({
              type: 'object',
              required: ['id'],
              discriminator: 'kind',
              properties: { id: { type: 'integer', format: 'int64' }, kind: { type: 'string' } },
              allOf: [{ $ref: '#/definitions/Base' }],
              additionalProperties: false,
              'x-nullable': true,
            }),
          );
        });

        specify('should detect keywords OpenAPI 2.0 lacks', function () {
          ['anyOf', 'oneOf', 'not'].forEach((keyword) =>
            assert.isTrue(detect({ [keyword]: keyword === 'not' ? {} : [{}] }), keyword),
          );
          assert.isTrue(detect({ writeOnly: true }));
          assert.isTrue(detect({ deprecated: true }));
          assert.isTrue(detect({ properties: { a: { anyOf: [{}] } } }));
        });

        specify('should detect type lists and the null type', function () {
          assert.isTrue(detect({ type: ['string', 'null'] }));
          assert.isTrue(detect({ type: 'null' }));
        });

        specify('should detect arrays without items', function () {
          assert.isTrue(detect({ type: 'array' }));
          assert.isTrue(detect({ properties: { tags: { type: 'array' } } }));
        });
      });

      context('value rules', function () {
        specify('should rewrite const, exclusive bounds and examples', function () {
          assertLosslessRule({ const: 'a' }, { enum: ['a'] });
          assertLosslessRule({ exclusiveMinimum: 5 }, { minimum: 5, exclusiveMinimum: true });
          assertLosslessRule({ type: 'string', examples: ['x'] }, { type: 'string', example: 'x' });
          assertLosslessRule({ type: 'object', required: [] }, { type: 'object' });
        });

        specify('should collapse a single-type list', function () {
          assertLosslessRule({ type: ['string'] }, { type: 'string' });
        });
      });

      context('null', function () {
        specify('should allow null through x-nullable next to a single type', function () {
          const input = { type: ['string', 'null'], maxLength: 5 };
          const { output, warnings } = downgrade(input);

          assert.deepEqual(output, { type: 'string', maxLength: 5, 'x-nullable': true });
          assert.deepEqual(codes(warnings), ['nullable-extension']);
          assertSameMeaning(input, output, { nullThroughExtension: true });
        });

        specify('should keep null in an enum allowed by x-nullable', function () {
          const { output } = downgrade({ type: ['string', 'null'], enum: ['a', null] });

          assert.deepEqual(output, { type: 'string', enum: ['a', null], 'x-nullable': true });
        });

        specify('should give a null-only schema an enum of null', function () {
          assertLosslessRule({ type: 'null' }, { enum: [null], 'x-nullable': true });
          assertLosslessRule({ const: null }, { enum: [null], 'x-nullable': true });
        });

        specify('should add items to a nullable array', function () {
          const { output } = downgrade({ type: ['array', 'null'] });

          assert.deepEqual(output, { type: 'array', 'x-nullable': true, items: {} });
        });

        specify('should move a list of several types to x-conversion-type', function () {
          const input = { type: ['string', 'integer', 'null'], minLength: 1, minimum: 2 };
          const { output, warnings } = downgrade(input);

          assert.deepEqual(output, {
            minLength: 1,
            minimum: 2,
            'x-conversion-type': ['string', 'integer', 'null'],
            'x-nullable': true,
          });
          assert.deepEqual(codes(warnings), ['moved-keyword']);
          assertNeverStricter(input, output);
        });
      });

      context('schemas that accept nothing', function () {
        specify('should reject every value without not', function () {
          assertLosslessRule(false as any, REJECT_ALL);
          // Ajv refuses to compile an empty enum, so only the output is compared
          assert.deepEqual(downgrade({ enum: [] }).output, REJECT_ALL);
          assertSameMeaning(false, REJECT_ALL);
          assertLosslessRule(
            { type: 'object', properties: { secret: false } },
            { type: 'object', properties: { secret: REJECT_ALL } },
          );
          assertLosslessRule({ type: 'string', const: null }, { type: 'string', ...REJECT_ALL });
        });

        specify('should keep an existing allOf', function () {
          const { output, warnings } = downgrade({ allOf: [{ minLength: 1 }], enum: [] });

          assert.deepEqual(output, { allOf: [{ minLength: 1 }, ...REJECT_ALL.allOf] });
          assert.lengthOf(warnings, 0);
        });
      });

      context('keywords without an OpenAPI 2.0 form', function () {
        specify('should move anyOf, oneOf and not', function () {
          const input = {
            anyOf: [{ type: 'string' }, { type: 'integer' }],
            oneOf: [{ minimum: 1 }, { maximum: 0 }],
            not: { const: 3 },
          };
          const { output, warnings } = downgrade(input);

          assert.deepEqual(output, {
            'x-conversion-anyOf': [{ type: 'string' }, { type: 'integer' }],
            'x-conversion-oneOf': [{ minimum: 1 }, { maximum: 0 }],
            'x-conversion-not': { enum: [3] },
          });
          assert.deepEqual(codes(warnings), ['moved-keyword', 'moved-keyword', 'moved-keyword']);
          assertNeverStricter(input, output);
        });

        specify('should move conditionals together instead of folding them', function () {
          const input = {
            if: { required: ['A'] },
            then: { required: ['B'] },
            else: { maxProperties: 0 },
          };
          const { output, warnings } = downgrade(input);

          assert.deepEqual(output, {
            'x-conversion-if': { required: ['A'] },
            'x-conversion-then': { required: ['B'] },
            'x-conversion-else': { maxProperties: 0 },
          });
          assert.deepEqual(codes(warnings), ['moved-keyword']);
          assertNeverStricter(input, output);
        });

        specify('should move dependencies instead of folding them', function () {
          const input = {
            dependentRequired: { A: ['B'] },
            dependentSchemas: { C: { required: ['A'] } },
            dependencies: { A: ['C'] },
          };
          const { output, warnings } = downgrade(input);

          assert.deepEqual(output, {
            'x-conversion-dependentRequired': { A: ['B'] },
            'x-conversion-dependentSchemas': { C: { required: ['A'] } },
            'x-conversion-dependencies': { A: ['C'] },
          });
          assert.lengthOf(warnings, 3);
          assertNeverStricter(input, output);
        });

        specify('should move tuples and keep items for the array', function () {
          const input = { type: 'array', prefixItems: [{ type: 'string' }], items: false };
          const { output } = downgrade(input);

          assert.deepEqual(output, {
            type: 'array',
            'x-conversion-prefixItems': [{ type: 'string' }],
            'x-conversion-items': REJECT_ALL,
            items: {},
          });
          assertNeverStricter(input, output);
        });

        specify('should move Draft 4 tuple items too', function () {
          const input = { type: 'array', items: [{ type: 'string' }], additionalItems: false };
          const { output } = downgrade(input);

          assert.deepEqual(output, {
            type: 'array',
            'x-conversion-items': [{ type: 'string' }],
            'x-conversion-additionalItems': REJECT_ALL,
            items: {},
          });
        });

        specify('should remove writeOnly, deprecated and unknown keywords', function () {
          const { output, warnings } = downgrade({
            type: 'string',
            writeOnly: true,
            deprecated: true,
            nullable: true,
          });

          assert.deepEqual(output, { type: 'string' });
          assert.deepEqual(codes(warnings), [
            'dropped-keyword',
            'dropped-keyword',
            'dropped-keyword',
          ]);
        });
      });

      context('$ref', function () {
        specify('should move validation siblings with x-nullable into allOf', function () {
          const { output } = downgrade({
            $ref: '#/definitions/A',
            type: ['string', 'null'],
            description: 'd',
          });

          assert.deepEqual(output, {
            description: 'd',
            allOf: [{ type: 'string', 'x-nullable': true }, { $ref: '#/definitions/A' }],
          });
        });

        specify('should keep the siblings of a $ref next to discriminator', function () {
          const { output, warnings } = downgrade({
            $ref: '#/definitions/Base',
            discriminator: 'kind',
            required: ['kind'],
            properties: { kind: { type: 'string' } },
            allOf: [{ type: 'object' }],
          });

          assert.deepEqual(output, {
            discriminator: 'kind',
            required: ['kind'],
            properties: { kind: { type: 'string' } },
            allOf: [{ type: 'object' }, { $ref: '#/definitions/Base' }],
          });
          assert.deepEqual(codes(warnings), []);
        });

        specify('should return a JSON Reference when only $ref is left', function () {
          const warnings = createWarnings();
          const result = downgradeSchema(
            new ObjectElement({ $ref: '#/definitions/A', $comment: 'c' }),
            warnings,
            openAPI2Profile,
          );

          assert.isTrue(isJSONReferenceElement(result));
          assert.strictEqual(result.meta.get('referenced-element').toValue(), 'schema');
        });

        specify('should return an OpenAPI 2.0 Schema Object otherwise', function () {
          const result = downgradeSchema(
            new ObjectElement({ type: ['string', 'null'] }),
            createWarnings(),
            openAPI2Profile,
          );

          assert.isTrue(isSchemaElement(result));
        });
      });
    });
  });
});
