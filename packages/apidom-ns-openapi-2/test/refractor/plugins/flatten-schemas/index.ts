import { expect } from 'chai';
import dedent from 'dedent';
import { toValue, dispatchRefractorPlugins, ObjectElement } from '@swagger-api/apidom-core';
import { parse } from '@swagger-api/apidom-parser-adapter-yaml-1-2';
import { isJSONReferenceElement } from '@swagger-api/apidom-ns-json-schema-draft-4';

import {
  SwaggerElement,
  refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
} from '../../../../src/index.ts';
import type { RefractorPluginFlattenSchemasOptions } from '../../../../src/index.ts';

const flatten = async (yaml: string, options: RefractorPluginFlattenSchemasOptions = {}) => {
  const apiDOM = await parse(dedent(yaml));
  return SwaggerElement.refract(apiDOM.result, {
    plugins: [refractorPluginFlattenSchemas(options)],
  }) as SwaggerElement;
};

const flattenCyclic = async (yaml: string, makeCycle: (swaggerElement: SwaggerElement) => void) => {
  const apiDOM = await parse(dedent(yaml));
  const swaggerElement = SwaggerElement.refract(apiDOM.result) as SwaggerElement;
  makeCycle(swaggerElement);
  dispatchRefractorPlugins(swaggerElement, [refractorPluginFlattenSchemas()], {
    toolboxCreator: createToolbox,
    visitorOptions: { keyMap, nodeTypeGetter: getNodeType },
  });
  // serializable: no cyclic structure left
  return JSON.parse(JSON.stringify(toValue(swaggerElement)));
};

const responseSchema = (swaggerElement: SwaggerElement) =>
  swaggerElement
    .get('paths')
    .get('/nodes')
    .get('get')
    .get('responses')
    .get('200')
    .get('schema') as ObjectElement;

describe('refractor', function () {
  context('plugins', function () {
    context('flatten-schemas', function () {
      specify('should flatten responses into definitions', async function () {
        const swaggerElement = await flatten(`
          swagger: '2.0'
          paths:
            /pets:
              get:
                responses:
                  '200':
                    description: pets
                    headers:
                      X-Rate:
                        type: integer
                    schema:
                      type: object
                      x-extension: copied
                      properties:
                        owner:
                          type: object
                          properties:
                            name:
                              type: string
                  '201':
                    description: list
                    schema:
                      type: array
                      items:
                        type: object
                        properties:
                          id:
                            type: integer
                  default:
                    description: map
                    schema:
                      type: object
                      additionalProperties:
                        type: object
                        properties:
                          count:
                            type: integer
        `);
        const value = toValue(swaggerElement);
        const { responses } = value.paths['/pets'].get;

        expect(responses['200'].schema).to.deep.equal({
          $ref: '#/definitions/inline_response_200',
          'x-extension': 'copied',
        });
        expect(responses['201'].schema).to.deep.equal({
          type: 'array',
          items: { $ref: '#/definitions/inline_response_201' },
        });
        expect(responses.default.schema).to.deep.equal({
          type: 'object',
          additionalProperties: { $ref: '#/definitions/inline_response_default' },
        });
        expect(value.definitions).to.deep.equal({
          inline_response_200_owner: { type: 'object', properties: { name: { type: 'string' } } },
          inline_response_200: {
            type: 'object',
            'x-extension': 'copied',
            properties: { owner: { $ref: '#/definitions/inline_response_200_owner' } },
          },
          inline_response_201: { type: 'object', properties: { id: { type: 'integer' } } },
          inline_response_default: {
            type: 'object',
            properties: { count: { type: 'integer' } },
          },
        });
        const ref = swaggerElement
          .get('paths')
          .get('/pets')
          .get('get')
          .get('responses')
          .get('201')
          .get('schema')
          .get('items');
        expect(isJSONReferenceElement(ref)).to.be.true;
        expect(toValue(ref.meta.get('referenced-element'))).to.equal('schema');
      });

      specify('should flatten body parameters, named after the parameter', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths:
              /pets:
                post:
                  parameters:
                    - name: pet
                      in: body
                      schema:
                        properties:
                          tag:
                            type: object
                            properties:
                              label:
                                type: string
                    - name: limit
                      in: query
                      type: integer
                put:
                  parameters:
                    - name: pets
                      in: body
                      schema:
                        type: array
                        items:
                          title: PetUpdate
                          type: object
                          properties:
                            id:
                              type: integer
          `),
        );

        expect(value.paths['/pets'].post.parameters[0].schema).to.deep.equal({
          $ref: '#/definitions/pet',
        });
        expect(value.paths['/pets'].put.parameters[0].schema).to.deep.equal({
          type: 'array',
          items: { $ref: '#/definitions/PetUpdate' },
        });
        // put is read before post
        expect(Object.keys(value.definitions)).to.deep.equal(['PetUpdate', 'pets_tag', 'pet']);
      });

      specify('should flatten properties of definitions and avoid collisions', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths: {}
            definitions:
              Pet:
                type: object
                properties:
                  owner:
                    type: object
                    properties:
                      name:
                        type: string
                  tags:
                    type: array
                    items:
                      type: object
                      properties:
                        label:
                          type: string
                  category:
                    $ref: '#/definitions/Category'
              Pets:
                type: array
                items:
                  type: object
                  properties:
                    id:
                      type: integer
              Pet_owner:
                type: string
              Category:
                type: string
          `),
        );

        expect(value.definitions.Pet.properties).to.deep.equal({
          owner: { $ref: '#/definitions/Pet_owner_1' },
          tags: { type: 'array', items: { $ref: '#/definitions/Pet_tags' } },
          category: { $ref: '#/definitions/Category' },
        });
        expect(value.definitions.Pets.items).to.deep.equal({ $ref: '#/definitions/Pets_inner' });
      });

      specify('should flatten properties of array items of definitions', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths: {}
            definitions:
              Pets:
                type: array
                items:
                  type: object
                  properties:
                    owner:
                      type: object
                      properties:
                        name:
                          type: string
          `),
        );

        expect(value.definitions).to.deep.equal({
          Pets: { type: 'array', items: { $ref: '#/definitions/Pets_inner' } },
          Pets_inner: {
            type: 'object',
            properties: { owner: { $ref: '#/definitions/Pets_inner_owner' } },
          },
          Pets_inner_owner: { type: 'object', properties: { name: { type: 'string' } } },
        });
        expect(
          toValue(
            SwaggerElement.refract(value, {
              plugins: [refractorPluginFlattenSchemas()],
            }),
          ),
        ).to.deep.equal(value);
      });

      specify('should not overwrite a nested schema that has the same title', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths: {}
            definitions:
              Pet:
                type: object
                properties:
                  owner:
                    type: object
                    title: Shared
                    required: [id]
                    properties:
                      child:
                        type: object
                        title: Shared
                        properties:
                          name:
                            type: string
          `),
        );

        expect(value.definitions).to.deep.equal({
          Pet: { type: 'object', properties: { owner: { $ref: '#/definitions/Shared_1' } } },
          Shared: { type: 'object', title: 'Shared', properties: { name: { type: 'string' } } },
          Shared_1: {
            type: 'object',
            title: 'Shared',
            required: ['id'],
            properties: { child: { $ref: '#/definitions/Shared' } },
          },
        });
      });

      specify('should leave extensions of responses alone', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths:
              /pets:
                get:
                  responses:
                    x-template:
                      schema:
                        type: object
                        properties:
                          id:
                            type: integer
                    '200':
                      description: pets
                      schema:
                        type: object
                        properties:
                          name:
                            type: string
          `),
        );

        expect(value.paths['/pets'].get.responses).to.deep.equal({
          'x-template': { schema: { type: 'object', properties: { id: { type: 'integer' } } } },
          '200': { description: 'pets', schema: { $ref: '#/definitions/inline_response_200' } },
        });
        expect(Object.keys(value.definitions)).to.deep.equal(['inline_response_200']);
      });

      specify('should leave extensions of paths alone', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths:
              x-template:
                get:
                  responses:
                    '200':
                      description: template
                      schema:
                        type: object
                        properties:
                          id:
                            type: integer
              /pets:
                get:
                  responses:
                    '200':
                      description: pets
                      schema:
                        type: object
                        properties:
                          name:
                            type: string
          `),
        );

        expect(value.paths['x-template']).to.deep.equal({
          get: {
            responses: {
              '200': {
                description: 'template',
                schema: { type: 'object', properties: { id: { type: 'integer' } } },
              },
            },
          },
        });
        expect(Object.keys(value.definitions)).to.deep.equal(['inline_response_200']);
      });

      specify(
        'should flatten the properties of the members of a composed property',
        async function () {
          const value = toValue(
            await flatten(`
            swagger: '2.0'
            paths: {}
            definitions:
              Pet:
                type: object
                properties:
                  thing:
                    allOf:
                      - type: object
                        properties:
                          inner:
                            type: object
                            properties:
                              x:
                                type: string
          `),
          );

          expect(value.definitions).to.deep.equal({
            Pet: { type: 'object', properties: { thing: { $ref: '#/definitions/Pet_thing' } } },
            Pet_thing: {
              allOf: [
                {
                  type: 'object',
                  properties: { inner: { $ref: '#/definitions/Pet_thing_inner' } },
                },
              ],
            },
            Pet_thing_inner: { type: 'object', properties: { x: { type: 'string' } } },
          });
          expect(
            toValue(
              SwaggerElement.refract(value, {
                plugins: [refractorPluginFlattenSchemas()],
              }),
            ),
          ).to.deep.equal(value);
        },
      );

      context('given a schema that contains itself, which no rule extracts', function () {
        const responseYaml = `
          swagger: '2.0'
          paths:
            /nodes:
              get:
                responses:
                  '200':
                    description: ok
                    schema:
                      type: array
                      items: {}
        `;

        specify('should end the cycle of an array in a reference', async function () {
          const value = await flattenCyclic(responseYaml, (swaggerElement) => {
            const schema = responseSchema(swaggerElement);
            schema.set('items', schema);
          });

          expect(value.paths['/nodes'].get.responses['200'].schema).to.deep.equal({
            $ref: '#/definitions/inline_response_200',
          });
          expect(value.definitions).to.deep.equal({
            inline_response_200: {
              type: 'array',
              items: { $ref: '#/definitions/inline_response_200' },
            },
          });
        });

        specify(
          'should end the cycle of a schema outside the places that are flattened',
          async function () {
            // swagger-parser does not flatten the parameters of a Path Item, but it never leaves a
            // document cyclic
            const yaml = `
            swagger: '2.0'
            paths:
              /nodes:
                parameters:
                  - name: body
                    in: body
                    schema:
                      type: array
                      items: {}
          `;
            const value = await flattenCyclic(yaml, (swaggerElement) => {
              const parameter = swaggerElement
                .get('paths')
                .get('/nodes')
                .get('parameters')
                .get(0) as ObjectElement;
              const body = parameter.get('schema') as ObjectElement;
              body.set('items', body);
            });

            expect(value.paths['/nodes'].parameters[0].schema).to.deep.equal({
              $ref: '#/definitions/inline_model',
            });
            expect(value.definitions).to.deep.equal({
              inline_model: { type: 'array', items: { $ref: '#/definitions/inline_model' } },
            });
          },
        );

        specify('should end the cycle of a definition in a reference to it', async function () {
          const yaml = `
            swagger: '2.0'
            definitions:
              Node:
                type: array
                items: {}
          `;
          const value = await flattenCyclic(yaml, (swaggerElement) => {
            const node = (swaggerElement.get('definitions') as ObjectElement).get(
              'Node',
            ) as ObjectElement;
            node.set('items', node);
          });

          expect(value.definitions).to.deep.equal({
            Node: { type: 'array', items: { $ref: '#/definitions/Node' } },
          });
        });

        specify('should be idempotent', async function () {
          const value = await flattenCyclic(responseYaml, (swaggerElement) => {
            const schema = responseSchema(swaggerElement);
            schema.set('items', schema);
          });
          const again = toValue(await flatten(JSON.stringify(value)));

          expect(again).to.deep.equal(value);
        });
      });

      context('given identical inline schemas', function () {
        const yaml = `
          swagger: '2.0'
          paths:
            /a:
              get:
                responses:
                  '200':
                    description: a
                    schema:
                      type: object
                      properties:
                        id:
                          type: integer
            /b:
              get:
                responses:
                  '200':
                    description: b
                    schema:
                      type: object
                      properties:
                        id:
                          type: integer
        `;

        specify('should share one definition', async function () {
          const value = toValue(await flatten(yaml));

          expect(value.paths['/b'].get.responses['200'].schema).to.deep.equal({
            $ref: '#/definitions/inline_response_200',
          });
          expect(Object.keys(value.definitions)).to.deep.equal(['inline_response_200']);
        });

        specify('should extract each one with skipMatches', async function () {
          const value = toValue(await flatten(yaml, { skipMatches: true }));

          expect(Object.keys(value.definitions)).to.deep.equal([
            'inline_response_200',
            'inline_response_200_1',
          ]);
        });
      });

      specify('should rewrite references into moved schemas', async function () {
        const value = toValue(
          await flatten(`
            swagger: '2.0'
            paths:
              /pets:
                get:
                  responses:
                    '200':
                      description: pets
                      schema:
                        type: object
                        properties:
                          owner:
                            type: object
                            properties:
                              name:
                                type: string
            definitions:
              Owner:
                $ref: '#/paths/~1pets/get/responses/200/schema/properties/owner'
          `),
        );

        expect(value.definitions.Owner).to.deep.equal({
          $ref: '#/definitions/inline_response_200_owner',
        });
      });

      specify(
        'should keep references and schemas without properties as they are',
        async function () {
          const yaml = `
          swagger: '2.0'
          paths:
            /pets:
              get:
                parameters:
                  - $ref: '#/parameters/limit'
                  - name: raw
                    in: body
                    schema:
                      type: string
                responses:
                  '200':
                    $ref: '#/responses/Pets'
                  '201':
                    description: external
                    schema:
                      $ref: './pet.yaml'
        `;
          const before = toValue(SwaggerElement.refract((await parse(dedent(yaml))).result));
          const after = toValue(await flatten(yaml));

          expect(after).to.deep.equal(before);
        },
      );
    });
  });
});
