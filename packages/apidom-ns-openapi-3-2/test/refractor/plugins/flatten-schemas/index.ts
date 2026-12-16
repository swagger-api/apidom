import { expect } from 'chai';
import dedent from 'dedent';
import { toValue, dispatchRefractorPlugins, ObjectElement } from '@swagger-api/apidom-core';
import { parse } from '@swagger-api/apidom-parser-adapter-yaml-1-2';

import {
  OpenApi3_2Element,
  refractorPluginFlattenSchemas,
  isSchemaElement,
  SchemaElement,
  createToolbox,
  keyMap,
  getNodeType,
} from '../../../../src/index.ts';
import type { RefractorPluginFlattenSchemasOptions } from '../../../../src/index.ts';

const flatten = async (yaml: string, options: RefractorPluginFlattenSchemasOptions = {}) => {
  const apiDOM = await parse(dedent(yaml));
  return OpenApi3_2Element.refract(apiDOM.result, {
    plugins: [refractorPluginFlattenSchemas(options)],
  }) as OpenApi3_2Element;
};

const flattenCyclic = async (
  yaml: string,
  makeCycle: (openApiElement: OpenApi3_2Element) => void,
) => {
  const apiDOM = await parse(dedent(yaml));
  const openApiElement = OpenApi3_2Element.refract(apiDOM.result) as OpenApi3_2Element;
  makeCycle(openApiElement);
  dispatchRefractorPlugins(openApiElement, [refractorPluginFlattenSchemas()], {
    toolboxCreator: createToolbox,
    visitorOptions: { keyMap, nodeTypeGetter: getNodeType },
  });
  // serializable: no cyclic structure left
  return JSON.parse(JSON.stringify(toValue(openApiElement)));
};

const responseSchema = (openApiElement: OpenApi3_2Element) =>
  openApiElement
    .get('paths')
    .get('/nodes')
    .get('get')
    .get('responses')
    .get('200')
    .get('content')
    .get('application/json')
    .get('schema') as ObjectElement;

describe('refractor', function () {
  context('plugins', function () {
    context('flatten-schemas', function () {
      specify('should flatten the swagger-parser README example', async function () {
        const openApiElement = await flatten(`
          openapi: 3.2.0
          info:
            version: 1.0.0
            title: Swagger Petstore
          paths:
            /pets:
              get:
                responses:
                  '200':
                    description: An paged array of pets
                    headers:
                      x-next:
                        schema:
                          type: string
                    content:
                      application/json:
                        schema:
                          type: object
                          properties:
                            id:
                              type: integer
                              format: int64
                            name:
                              type: string
        `);
        const response = toValue(openApiElement).paths['/pets'].get.responses['200'];

        expect(response.content['application/json'].schema).to.deep.equal({
          $ref: '#/components/schemas/inline_response_200',
        });
        expect(response.headers['x-next'].schema).to.deep.equal({ type: 'string' });
        expect(toValue(openApiElement).components).to.deep.equal({
          schemas: {
            inline_response_200: {
              type: 'object',
              properties: {
                id: { type: 'integer', format: 'int64' },
                name: { type: 'string' },
              },
            },
          },
        });
        const ref = openApiElement
          .get('paths')
          .get('/pets')
          .get('get')
          .get('responses')
          .get('200')
          .get('content')
          .get('application/json')
          .get('schema');
        expect(isSchemaElement(ref)).to.be.true;
      });

      specify(
        'should name request bodies after the path and properties after their parent',
        async function () {
          const openApiElement = await flatten(`
          openapi: 3.2.0
          paths:
            /pets/{petId}/photos.json:
              post:
                requestBody:
                  content:
                    application/json:
                      schema:
                        type: object
                        properties:
                          owner:
                            type: object
                            properties:
                              address:
                                type: object
                                properties:
                                  city:
                                    type: string
                          caption:
                            type: string
        `);
          const value = toValue(openApiElement);

          expect(
            value.paths['/pets/{petId}/photos.json'].post.requestBody.content['application/json']
              .schema,
          ).to.deep.equal({ $ref: '#/components/schemas/petId_photos_json_body' });
          expect(value.components.schemas).to.deep.equal({
            'petspetIdphotos.json_owner_address': {
              type: 'object',
              properties: { city: { type: 'string' } },
            },
            'petspetIdphotos.json_owner': {
              type: 'object',
              properties: {
                address: { $ref: '#/components/schemas/petspetIdphotos.json_owner_address' },
              },
            },
            petId_photos_json_body: {
              type: 'object',
              properties: {
                owner: { $ref: '#/components/schemas/petspetIdphotos.json_owner' },
                caption: { type: 'string' },
              },
            },
          });
        },
      );

      specify('should prefer title and avoid name collisions', async function () {
        const openApiElement = await flatten(`
          openapi: 3.2.0
          paths:
            /pets:
              post:
                requestBody:
                  content:
                    application/json:
                      schema:
                        title: New Pet
                        properties:
                          name:
                            type: string
                responses:
                  '200':
                    content:
                      application/json:
                        schema:
                          type: object
                          properties:
                            id:
                              type: integer
          components:
            schemas:
              inline_response_200:
                type: string
        `);
        const value = toValue(openApiElement);
        const operation = value.paths['/pets'].post;

        expect(operation.requestBody.content['application/json'].schema).to.deep.equal({
          $ref: '#/components/schemas/New%20Pet',
        });
        expect(operation.responses['200'].content['application/json'].schema).to.deep.equal({
          $ref: '#/components/schemas/inline_response_200_1',
        });
        expect(Object.keys(value.components.schemas)).to.deep.equal([
          'inline_response_200',
          'New Pet',
          'inline_response_200_1',
        ]);
      });

      specify('should flatten array and map responses', async function () {
        const openApiElement = await flatten(`
          openapi: 3.2.0
          paths:
            /list:
              get:
                responses:
                  '200':
                    content:
                      application/json:
                        schema:
                          type: array
                          x-extension: kept
                          items:
                            type: object
                            x-item: copied
                            properties:
                              id:
                                type: integer
            /map:
              get:
                responses:
                  default:
                    content:
                      application/json:
                        schema:
                          type: object
                          additionalProperties:
                            type: object
                            properties:
                              count:
                                type: integer
        `);
        const value = toValue(openApiElement);

        expect(
          value.paths['/list'].get.responses['200'].content['application/json'].schema,
        ).to.deep.equal({
          type: 'array',
          'x-extension': 'kept',
          items: { $ref: '#/components/schemas/inline_response_200', 'x-item': 'copied' },
        });
        expect(
          value.paths['/map'].get.responses.default.content['application/json'].schema,
        ).to.deep.equal({
          type: 'object',
          additionalProperties: { $ref: '#/components/schemas/inline_response_mapdefault' },
        });
        expect(value.components.schemas).to.deep.equal({
          inline_response_200: {
            type: 'object',
            'x-item': 'copied',
            properties: { id: { type: 'integer' } },
          },
          inline_response_mapdefault: {
            type: 'object',
            properties: { count: { type: 'integer' } },
          },
        });
      });

      specify('should flatten parameters', async function () {
        const openApiElement = await flatten(`
          openapi: 3.2.0
          paths:
            /pets:
              get:
                parameters:
                  - name: filter
                    in: query
                    schema:
                      type: object
                      properties:
                        tag:
                          type: string
                  - name: ids
                    in: query
                    schema:
                      type: array
                      items:
                        type: object
                        properties:
                          id:
                            type: integer
                  - name: limit
                    in: query
                    schema:
                      type: integer
        `);
        const value = toValue(openApiElement);
        const [filter, ids, limit] = value.paths['/pets'].get.parameters;

        expect(filter.schema).to.deep.equal({ $ref: '#/components/schemas/filter' });
        expect(ids.schema).to.deep.equal({
          type: 'array',
          items: { $ref: '#/components/schemas/ids' },
        });
        expect(limit.schema).to.deep.equal({ type: 'integer' });
        expect(value.components.schemas).to.deep.equal({
          filter: { type: 'object', properties: { tag: { type: 'string' } } },
          ids: { type: 'object', properties: { id: { type: 'integer' } } },
        });
      });

      specify('should flatten properties of component schemas', async function () {
        const openApiElement = await flatten(`
          openapi: 3.2.0
          components:
            schemas:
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
                  labels:
                    type: object
                    additionalProperties:
                      type: object
                      properties:
                        text:
                          type: string
                  category:
                    $ref: '#/components/schemas/Category'
              Pets:
                type: array
                items:
                  type: object
                  properties:
                    id:
                      type: integer
              Category:
                type: string
        `);
        const { schemas } = toValue(openApiElement).components;

        expect(schemas.Pet.properties).to.deep.equal({
          owner: { $ref: '#/components/schemas/Pet_owner' },
          tags: { type: 'array', items: { $ref: '#/components/schemas/Pet_tags' } },
          labels: {
            type: 'object',
            additionalProperties: { $ref: '#/components/schemas/Pet_labels' },
          },
          category: { $ref: '#/components/schemas/Category' },
        });
        expect(schemas.Pets.items).to.deep.equal({ $ref: '#/components/schemas/Pets_inner' });
        expect(Object.keys(schemas)).to.deep.equal([
          'Pet',
          'Pets',
          'Category',
          'Pet_owner',
          'Pet_tags',
          'Pet_labels',
          'Pets_inner',
        ]);
      });

      specify('should flatten properties of array items of component schemas', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            components:
              schemas:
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

        expect(value.components.schemas).to.deep.equal({
          Pets: { type: 'array', items: { $ref: '#/components/schemas/Pets_inner' } },
          Pets_inner: {
            type: 'object',
            properties: { owner: { $ref: '#/components/schemas/Pets_inner_owner' } },
          },
          Pets_inner_owner: { type: 'object', properties: { name: { type: 'string' } } },
        });
        expect(
          toValue(
            OpenApi3_2Element.refract(value, {
              plugins: [refractorPluginFlattenSchemas()],
            }),
          ),
        ).to.deep.equal(value);
      });

      specify('should not overwrite a nested schema that has the same title', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            components:
              schemas:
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

        expect(value.components.schemas).to.deep.equal({
          Pet: { type: 'object', properties: { owner: { $ref: '#/components/schemas/Shared_1' } } },
          Shared: { type: 'object', title: 'Shared', properties: { name: { type: 'string' } } },
          Shared_1: {
            type: 'object',
            title: 'Shared',
            required: ['id'],
            properties: { child: { $ref: '#/components/schemas/Shared' } },
          },
        });
      });

      specify('should keep the array of a map of arrays in a response', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              /pets:
                get:
                  responses:
                    '200':
                      description: pets by owner
                      content:
                        application/json:
                          schema:
                            type: object
                            additionalProperties:
                              type: array
                              minItems: 1
                              items:
                                type: object
                                properties:
                                  id:
                                    type: integer
          `),
        );

        expect(
          value.paths['/pets'].get.responses['200'].content['application/json'].schema,
        ).to.deep.equal({
          type: 'object',
          additionalProperties: {
            type: 'array',
            minItems: 1,
            items: { $ref: '#/components/schemas/inline_response_map_items200' },
          },
        });
        expect(value.components.schemas).to.deep.equal({
          inline_response_map_items200: { type: 'object', properties: { id: { type: 'integer' } } },
        });
      });

      specify('should not extract the items of a map of arrays that has an $id', async function () {
        const value = toValue(
          await flatten(`
          openapi: 3.2.0
          paths:
            /pets:
              get:
                responses:
                  '200':
                    description: ok
                    content:
                      application/json:
                        schema:
                          $id: https://example.com/map
                          type: object
                          additionalProperties:
                            type: array
                            items:
                              type: object
                              properties:
                                id:
                                  type: integer
          `),
        );

        // a reference to components would resolve against the $id, where there are none
        expect(
          value.paths['/pets'].get.responses['200'].content['application/json'].schema,
        ).to.deep.equal({
          $id: 'https://example.com/map',
          type: 'object',
          additionalProperties: {
            type: 'array',
            items: { type: 'object', properties: { id: { type: 'integer' } } },
          },
        });
        expect(value.components).to.equal(undefined);
      });

      specify('should leave extensions of responses alone', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              /pets:
                get:
                  responses:
                    x-template:
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              id:
                                type: integer
                    '200':
                      description: pets
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              name:
                                type: string
          `),
        );

        expect(value.paths['/pets'].get.responses).to.deep.equal({
          'x-template': {
            content: {
              'application/json': {
                schema: { type: 'object', properties: { id: { type: 'integer' } } },
              },
            },
          },
          '200': {
            description: 'pets',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/inline_response_200' },
              },
            },
          },
        });
        expect(Object.keys(value.components.schemas)).to.deep.equal(['inline_response_200']);
      });

      specify('should leave extensions of paths alone', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              x-template:
                get:
                  responses:
                    '200':
                      description: template
                      content:
                        application/json:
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
                      content:
                        application/json:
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
                content: {
                  'application/json': {
                    schema: { type: 'object', properties: { id: { type: 'integer' } } },
                  },
                },
              },
            },
          },
        });
        expect(Object.keys(value.components.schemas)).to.deep.equal(['inline_response_200']);
      });

      specify('should flatten what the definitions extract on the way', async function () {
        const options = { flattenComposedSchemas: true };
        const value = toValue(
          await flatten(
            `
            openapi: 3.2.0
            components:
              schemas:
                Root:
                  allOf:
                    - allOf:
                        - type: object
                          properties:
                            id:
                              type: string
          `,
            options,
          ),
        );

        expect(value.components.schemas).to.deep.equal({
          Root: { allOf: [{ $ref: '#/components/schemas/RootAllOf_1' }] },
          RootAllOf_1: { allOf: [{ $ref: '#/components/schemas/RootAllOf_1AllOf_1' }] },
          RootAllOf_1AllOf_1: { type: 'object', properties: { id: { type: 'string' } } },
        });
        expect(
          toValue(
            OpenApi3_2Element.refract(value, {
              plugins: [refractorPluginFlattenSchemas(options)],
            }),
          ),
        ).to.deep.equal(value);
      });

      specify(
        'should follow a reference into a dropped schema to the retained one',
        async function () {
          const value = toValue(
            await flatten(`
            openapi: 3.2.0
            paths:
              /a:
                get:
                  responses:
                    '200':
                      description: a
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              owner:
                                type: object
                                properties:
                                  name:
                                    type: string
              /b:
                get:
                  responses:
                    '200':
                      description: b
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              owner:
                                type: object
                                properties:
                                  name:
                                    type: string
              /c:
                get:
                  parameters:
                    - name: q
                      in: query
                      schema:
                        $ref: '#/paths/~1b/get/responses/200/content/application~1json/schema/properties/owner/properties/name'
                  responses:
                    '200':
                      description: c
          `),
          );

          expect(value.paths['/c'].get.parameters[0].schema).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200_owner/properties/name',
          });
          expect(value.components.schemas).to.deep.equal({
            inline_response_200: {
              type: 'object',
              properties: { owner: { $ref: '#/components/schemas/inline_response_200_owner' } },
            },
            inline_response_200_owner: {
              type: 'object',
              properties: { name: { type: 'string' } },
            },
          });
        },
      );

      specify(
        'should pair a dropped schema with the shape the retained one was extracted in',
        async function () {
          const value = toValue(
            await flatten(
              `
            openapi: 3.2.0
            paths:
              /a:
                get:
                  responses:
                    '200':
                      description: a
                      content:
                        application/json:
                          schema:
                            type: object
                            allOf:
                              - $ref: '#/components/schemas/Base'
                            properties:
                              owner:
                                type: object
                                properties:
                                  name:
                                    type: string
              /b:
                get:
                  responses:
                    '200':
                      description: b
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              p:
                                type: object
                                allOf:
                                  - $ref: '#/components/schemas/Base'
                                properties:
                                  owner:
                                    type: object
                                    properties:
                                      name:
                                        type: string
              /c:
                get:
                  parameters:
                    - name: q
                      in: query
                      schema:
                        $ref: '#/paths/~1b/get/responses/200/content/application~1json/schema/properties/p/properties/owner/properties/name'
                  responses:
                    '200':
                      description: c
            components:
              schemas:
                Base:
                  type: object
          `,
              { flattenComposedSchemas: true },
            ),
          );

          expect(value.paths['/c'].get.parameters[0].schema).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200_owner/properties/name',
          });
        },
      );

      context('given identical inline schemas', function () {
        const yaml = `
          openapi: 3.2.0
          paths:
            /a:
              get:
                responses:
                  '200':
                    content:
                      application/json:
                        schema:
                          type: object
                          properties:
                            id:
                              type: integer
            /b:
              get:
                responses:
                  '200':
                    content:
                      application/json:
                        schema:
                          type: object
                          properties:
                            id:
                              type: integer
        `;

        specify('should share one schema', async function () {
          const value = toValue(await flatten(yaml));

          expect(
            value.paths['/b'].get.responses['200'].content['application/json'].schema,
          ).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200',
          });
          expect(Object.keys(value.components.schemas)).to.deep.equal(['inline_response_200']);
        });

        specify('should extract each one with skipMatches', async function () {
          const value = toValue(await flatten(yaml, { skipMatches: true }));

          expect(
            value.paths['/b'].get.responses['200'].content['application/json'].schema,
          ).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200_1',
          });
          expect(Object.keys(value.components.schemas)).to.deep.equal([
            'inline_response_200',
            'inline_response_200_1',
          ]);
        });
      });

      context('given composed schemas', function () {
        const yaml = `
          openapi: 3.2.0
          paths:
            /pets:
              post:
                requestBody:
                  content:
                    application/json:
                      schema:
                        allOf:
                          - $ref: '#/components/schemas/Pet'
                          - type: object
                            properties:
                              extra:
                                type: string
                          - type: object
                            properties:
                              more:
                                type: string
          components:
            schemas:
              Pet:
                type: object
        `;

        specify('should keep members inline by default', async function () {
          const value = toValue(await flatten(yaml));

          expect(
            value.paths['/pets'].post.requestBody.content['application/json'].schema,
          ).to.deep.equal({
            $ref: '#/components/schemas/pets_body',
          });
          expect(value.components.schemas.pets_body.allOf[1]).to.deep.equal({
            type: 'object',
            properties: { extra: { type: 'string' } },
          });
        });

        specify(
          'should extract members with flattenComposedSchemas, named like swagger-parser',
          async function () {
            const value = toValue(await flatten(yaml, { flattenComposedSchemas: true }));

            expect(value.components.schemas.pets_body.allOf).to.deep.equal([
              { $ref: '#/components/schemas/Pet' },
              { $ref: '#/components/schemas/petsAllOf_2' },
              { $ref: '#/components/schemas/petspetsAllOf_2_3' },
            ]);
            expect(Object.keys(value.components.schemas)).to.deep.equal([
              'Pet',
              'petsAllOf_2',
              'petspetsAllOf_2_3',
              'pets_body',
            ]);
          },
        );
      });

      specify('should keep references and primitive schemas as they are', async function () {
        const yaml = `
          openapi: 3.2.0
          paths:
            /pets:
              get:
                parameters:
                  - $ref: '#/components/parameters/limit'
                requestBody:
                  content:
                    text/plain:
                      schema:
                        type: string
                responses:
                  '200':
                    $ref: '#/components/responses/Pets'
                  '201':
                    content:
                      application/json:
                        schema:
                          $ref: './pet.yaml'
        `;
        const before = toValue(OpenApi3_2Element.refract((await parse(dedent(yaml))).result));
        const after = toValue(await flatten(yaml));

        expect(after).to.deep.equal(before);
      });

      specify('should rewrite references into moved schemas', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              /pets:
                get:
                  responses:
                    '200':
                      content:
                        application/json:
                          schema:
                            type: object
                            discriminator:
                              propertyName: kind
                              mapping:
                                owner: '#/paths/~1pets/get/responses/200/content/application~1json/schema/properties/owner'
                            properties:
                              owner:
                                type: object
                                properties:
                                  name:
                                    type: string
            components:
              schemas:
                Owner:
                  $ref: '#/paths/~1pets/get/responses/200/content/application~1json/schema/properties/owner'
                OwnerName:
                  $ref: '#/paths/~1pets/get/responses/200/content/application~1json/schema/properties/owner/properties/name'
          `),
        );

        expect(value.components.schemas.Owner).to.deep.equal({
          $ref: '#/components/schemas/inline_response_200_owner',
        });
        expect(value.components.schemas.OwnerName).to.deep.equal({
          $ref: '#/components/schemas/inline_response_200_owner/properties/name',
        });
        expect(value.components.schemas.inline_response_200.discriminator.mapping).to.deep.equal({
          owner: '#/components/schemas/inline_response_200_owner',
        });
      });

      specify('should treat a type array containing object as an object schema', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              /pets:
                get:
                  responses:
                    '200':
                      content:
                        application/json:
                          schema:
                            type: [object, 'null']
                            properties:
                              id:
                                type: integer
          `),
        );

        expect(
          value.paths['/pets'].get.responses['200'].content['application/json'].schema,
        ).to.deep.equal({ $ref: '#/components/schemas/inline_response_200' });
        expect(value.components.schemas.inline_response_200.type).to.deep.equal(['object', 'null']);
      });

      specify(
        'should flatten query and additional operations after the HTTP methods',
        async function () {
          const value = toValue(
            await flatten(`
            openapi: 3.2.0
            paths:
              /pets:
                additionalOperations:
                  COPY:
                    responses:
                      '200':
                        content:
                          application/json:
                            schema:
                              type: object
                              properties:
                                copied:
                                  type: boolean
                query:
                  responses:
                    '200':
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              found:
                                type: integer
                post:
                  responses:
                    '200':
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              created:
                                type: boolean
          `),
          );
          const pathItem = value.paths['/pets'];

          expect(pathItem.post.responses['200'].content['application/json'].schema).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200',
          });
          expect(pathItem.query.responses['200'].content['application/json'].schema).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200_1',
          });
          expect(
            pathItem.additionalOperations.COPY.responses['200'].content['application/json'].schema,
          ).to.deep.equal({ $ref: '#/components/schemas/inline_response_200_2' });
        },
      );

      specify('should name media types after a map like swagger-parser', async function () {
        const value = toValue(
          await flatten(`
            openapi: 3.2.0
            paths:
              /a:
                get:
                  responses:
                    '200':
                      content:
                        application/json:
                          schema:
                            type: object
                            additionalProperties:
                              type: object
                              properties:
                                five:
                                  type: string
                        text/plain:
                          schema:
                            type: object
                            properties:
                              six:
                                type: string
          `),
        );
        const { content } = value.paths['/a'].get.responses['200'];

        expect(content['application/json'].schema.additionalProperties).to.deep.equal({
          $ref: '#/components/schemas/inline_response_map200',
        });
        expect(content['text/plain'].schema).to.deep.equal({
          $ref: '#/components/schemas/inline_response_inline_response_map200',
        });
      });

      context('given a schema that contains itself, which no rule extracts', function () {
        const responseYaml = `
          openapi: 3.2.0
          paths:
            /nodes:
              get:
                responses:
                  '200':
                    description: ok
                    content:
                      application/json:
                        schema:
                          type: array
                          items: {}
        `;

        specify('should end the cycle of an array in a reference', async function () {
          const value = await flattenCyclic(responseYaml, (openApiElement) => {
            const schema = responseSchema(openApiElement);
            schema.set('items', schema);
          });

          expect(
            value.paths['/nodes'].get.responses['200'].content['application/json'].schema,
          ).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200',
          });
          expect(value.components).to.deep.equal({
            schemas: {
              inline_response_200: {
                type: 'array',
                items: { $ref: '#/components/schemas/inline_response_200' },
              },
            },
          });
        });

        specify(
          'should end the cycle of a schema outside the places that are flattened',
          async function () {
            // swagger-parser flattens neither the parameters of a Path Item nor components other than
            // schemas, but it never leaves a document cyclic
            const yaml = `
            openapi: 3.2.0
            paths:
              /nodes:
                parameters:
                  - name: filter
                    in: query
                    schema:
                      type: array
                      items: {}
            components:
              responses:
                Nodes:
                  description: ok
                  content:
                    application/json:
                      schema:
                        type: array
                        items: {}
          `;
            const value = await flattenCyclic(yaml, (openApiElement) => {
              const parameter = openApiElement
                .get('paths')
                .get('/nodes')
                .get('parameters')
                .get(0) as ObjectElement;
              const filter = parameter.get('schema') as ObjectElement;
              filter.set('items', filter);
              const nodes = (openApiElement.get('components') as ObjectElement)
                .get('responses')
                .get('Nodes')
                .get('content')
                .get('application/json')
                .get('schema') as ObjectElement;
              nodes.set('items', nodes);
            });

            expect(value.paths['/nodes'].parameters[0].schema).to.deep.equal({
              $ref: '#/components/schemas/inline_model',
            });
            expect(
              value.components.responses.Nodes.content['application/json'].schema,
            ).to.deep.equal({ $ref: '#/components/schemas/inline_model_1' });
            expect(value.components.schemas).to.deep.equal({
              inline_model: {
                type: 'array',
                items: { $ref: '#/components/schemas/inline_model' },
              },
              inline_model_1: {
                type: 'array',
                items: { $ref: '#/components/schemas/inline_model_1' },
              },
            });
          },
        );

        specify(
          'should end the cycle of a component schema in a reference to it',
          async function () {
            const yaml = `
            openapi: 3.2.0
            components:
              schemas:
                Node:
                  type: array
                  items: {}
          `;
            const value = await flattenCyclic(yaml, (openApiElement) => {
              const node = (openApiElement.get('components') as ObjectElement)
                .get('schemas')
                .get('Node') as ObjectElement;
              node.set('items', node);
            });

            expect(value.components.schemas).to.deep.equal({
              Node: { type: 'array', items: { $ref: '#/components/schemas/Node' } },
            });
          },
        );

        specify('should be idempotent', async function () {
          const value = await flattenCyclic(responseYaml, (openApiElement) => {
            const schema = responseSchema(openApiElement);
            schema.set('items', schema);
          });
          const again = toValue(await flatten(JSON.stringify(value)));

          expect(again).to.deep.equal(value);
        });
      });

      context('given a schema with an $id', function () {
        const identifiedYaml = `
          openapi: 3.2.0
          paths:
            /nodes:
              get:
                responses:
                  '200':
                    description: ok
                    content:
                      application/json:
                        schema:
                          $id: urn:node
                          type: object
                          properties:
                            owner:
                              type: object
                              properties:
                                name:
                                  type: string
                            children:
                              type: array
                              items: {}
        `;

        specify('should not extract schemas from inside it', async function () {
          const value = toValue(await flatten(identifiedYaml));

          expect(
            value.paths['/nodes'].get.responses['200'].content['application/json'].schema,
          ).to.deep.equal({
            $ref: '#/components/schemas/inline_response_200',
          });
          // a reference with a fragment only would resolve inside the resource of the $id
          expect(value.components.schemas).to.deep.equal({
            inline_response_200: {
              $id: 'urn:node',
              type: 'object',
              properties: {
                owner: { type: 'object', properties: { name: { type: 'string' } } },
                children: { type: 'array', items: {} },
              },
            },
          });
        });

        specify('should end a cycle back to it in a reference to the resource', async function () {
          const value = await flattenCyclic(identifiedYaml, (openApiElement) => {
            const schema = responseSchema(openApiElement);
            schema.get('properties').get('children').set('items', schema);
          });

          expect(value.components.schemas.inline_response_200.properties.children).to.deep.equal({
            type: 'array',
            items: { $ref: '#' },
          });
        });

        specify('should end a cycle inside it in a reference relative to it', async function () {
          const yaml = `
            openapi: 3.2.0
            paths:
              /nodes:
                get:
                  responses:
                    '200':
                      description: ok
                      content:
                        application/json:
                          schema:
                            $id: https://example.com/resource
                            type: object
                            properties:
                              root:
                                type: object
                                properties:
                                  child: {}
          `;
          const value = await flattenCyclic(yaml, (openApiElement) => {
            const root = responseSchema(openApiElement)
              .get('properties')
              .get('root') as ObjectElement;
            root.get('properties').set('child', root);
          });

          // it stays where it is: a reference to components would not resolve inside the resource
          expect(value.components.schemas.inline_response_200).to.deep.equal({
            $id: 'https://example.com/resource',
            type: 'object',
            properties: {
              root: { type: 'object', properties: { child: { $ref: '#/properties/root' } } },
            },
          });
        });

        specify(
          'should end a cycle back to a copy of it in a reference to the resource',
          async function () {
            // dereferencing transcludes a copy that shares its members with the schema
            const value = await flattenCyclic(identifiedYaml, (openApiElement) => {
              const schema = responseSchema(openApiElement);
              const copy = new SchemaElement();
              copy.content = [...schema.content];
              schema.get('properties').get('children').set('items', copy);
            });

            expect(value.components.schemas.inline_response_200.properties.children).to.deep.equal({
              type: 'array',
              items: { $ref: '#' },
            });
          },
        );
      });

      specify('should be idempotent', async function () {
        const yaml = `
          openapi: 3.2.0
          paths:
            /pets:
              get:
                responses:
                  '200':
                    content:
                      application/json:
                        schema:
                          type: object
                          properties:
                            owner:
                              type: object
                              properties:
                                name:
                                  type: string
        `;
        const once = toValue(await flatten(yaml));
        const twice = toValue(
          OpenApi3_2Element.refract(once, { plugins: [refractorPluginFlattenSchemas()] }),
        );

        expect(twice).to.deep.equal(once);
      });
    });
  });
});
