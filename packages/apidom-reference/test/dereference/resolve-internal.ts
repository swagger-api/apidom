import { assert } from 'chai';
import { ObjectElement, RefElement, toValue } from '@swagger-api/apidom-core';

import { dereference, dereferenceApiDOM } from '../../src/index.ts';

export const baseURI = 'https://example.test/';

export type Documents = Record<string, unknown>;

export interface DereferenceDocumentsOptions {
  readonly mediaType: string;
  readonly circular?: 'ignore' | 'replace' | 'error';
  readonly internal?: boolean;
  readonly strategyOpts?: Record<string, unknown>;
  readonly circularReplacer?: (refElement: RefElement) => unknown;
}

const toOptions = (
  documents: Documents,
  {
    mediaType,
    circular = 'ignore',
    internal = false,
    strategyOpts = {},
    circularReplacer = (refElement: RefElement) =>
      new ObjectElement({ $ref: toValue(refElement.meta.get('$ref')) }),
  }: DereferenceDocumentsOptions,
): any => {
  const memoryResolver: any = {
    name: 'memory',
    canRead: (file: { uri: string }) => file.uri.startsWith(baseURI),
    read: async (file: { uri: string }) =>
      Buffer.from(JSON.stringify(documents[file.uri.slice(baseURI.length)])),
  };

  return {
    parse: { mediaType },
    resolve: { internal, resolvers: [memoryResolver], baseURI: `${baseURI}root.json` },
    dereference: {
      circular,
      strategyOpts,
      circularReplacer,
    },
  };
};

// fails on circular structures
const toJSON = (element: any) => JSON.parse(JSON.stringify(toValue(element)));

/**
 * Dereferences the in-memory `root.json`, with `resolve.internal: false` unless said otherwise.
 */
export const dereferenceDocuments = async (
  documents: Documents,
  options: DereferenceDocumentsOptions,
): Promise<any> => {
  const dereferenced = await dereference(`${baseURI}root.json`, toOptions(documents, options));

  return toJSON(dereferenced.result);
};

/**
 * Dereferences as `dereferenceDocuments` does, then dereferences the result once more.
 */
export const dereferenceDocumentsTwice = async (
  documents: Documents,
  options: DereferenceDocumentsOptions,
  { internal }: { readonly internal: boolean },
): Promise<[any, any]> => {
  const dereferenced = await dereference(`${baseURI}root.json`, toOptions(documents, options));
  const first = toJSON(dereferenced.result);
  const again = await dereferenceApiDOM(
    dereferenced.result as any,
    toOptions(documents, { ...options, internal }),
  );

  return [first, toJSON(again)];
};

/**
 * Asserts that every `#/...` reference in the value points at something in that value.
 */
export const assertLocalRefsResolve = (root: any) => {
  const walk = (value: any) => {
    if (value === null || typeof value !== 'object') return;

    if (typeof value.$ref === 'string' && value.$ref.startsWith('#/')) {
      const target = value.$ref
        .slice(2)
        .split('/')
        .reduce((acc: any, token: string) => acc?.[token], root);
      assert.isDefined(target, `dangling reference ${value.$ref}`);
    }

    Object.values(value).forEach(walk);
  };

  walk(root);
};

export interface SpecifyResolveInternalOptions {
  readonly mediaType: string;
  /** Builds a document holding the given named schemas. */
  readonly document: (schemas: Record<string, unknown>) => unknown;
  /** JSON Pointer tokens leading to the named schemas, e.g. `['components', 'schemas']`. */
  readonly location: string[];
  /** Whether cycles back into the entry document are written as absolute URIs. */
  readonly absoluteEntryReferences?: boolean;
}

/**
 * Behavior of `resolve.internal: false` shared by the specification strategies.
 */
export const specifyResolveInternal = ({
  mediaType,
  document,
  location,
  absoluteEntryReferences = false,
}: SpecifyResolveInternalOptions) => {
  const ref = (name: string, file = '') => ({ $ref: `${file}#/${location.join('/')}/${name}` });
  const object = (properties: Record<string, unknown>) => ({ type: 'object', properties });
  const integer = { type: 'integer' };
  const string = { type: 'string' };

  const run = async (documents: Documents, circular?: 'ignore' | 'replace') => {
    const actual = await dereferenceDocuments(documents, { mediaType, circular });
    assertLocalRefsResolve(actual);
    return location.reduce((acc, token) => acc[token], actual);
  };

  specify(
    'should resolve references local to an imported document and keep entry ones',
    async function () {
      const actual = await run({
        'root.json': document({
          Tag: integer,
          External: ref('PetWithTag', './ext.json'),
          Local: ref('Tag'),
        }),
        'ext.json': document({ PetWithTag: object({ tag: ref('Tag') }), Tag: string }),
      });

      assert.deepEqual(actual, {
        Tag: integer,
        External: object({ tag: string }),
        Local: ref('Tag'),
      });
    },
  );

  specify('should resolve a reference local to the last document of a chain', async function () {
    const actual = await run({
      'root.json': document({ Name: integer, External: ref('Pet', './second.json') }),
      'second.json': document({ Pet: object({ tag: ref('Tag', './third.json') }) }),
      'third.json': document({ Tag: object({ name: ref('Name') }), Name: string }),
    });

    assert.deepEqual(actual, {
      Name: integer,
      External: object({ tag: object({ name: string }) }),
    });
  });

  specify('should handle an imported document referring back to the entry one', async function () {
    const actual = await run({
      'root.json': document({
        First: ref('Holder', './ext.json'),
        Tag: integer,
        Alias: ref('Tag'),
        Second: ref('Holder', './ext.json'),
      }),
      'ext.json': document({
        Holder: object({ alias: ref('Alias', './root.json'), tag: ref('Tag', './root.json') }),
        Tag: string,
        Alias: string,
      }),
    });
    const holder = object({ alias: ref('Tag'), tag: integer });

    assert.deepEqual(actual, { First: holder, Tag: integer, Alias: ref('Tag'), Second: holder });
  });

  (['ignore', 'replace'] as const).forEach((circular) => {
    context(`and circular is ${circular}`, function () {
      specify('should point a recursive imported schema at its document', async function () {
        const actual = await run(
          {
            'root.json': document({
              First: ref('Node', './ext.json'),
              Second: ref('Node', './ext.json'),
            }),
            'ext.json': document({ Node: object({ next: ref('Node') }) }),
          },
          circular,
        );
        const node = object({ next: ref('Node', `${baseURI}ext.json`) });

        assert.deepEqual(actual, { First: node, Second: node });
      });

      specify('should handle mutually recursive imported schemas', async function () {
        const actual = await run(
          {
            'root.json': document({
              First: ref('A', './ext.json'),
              Second: ref('B', './ext.json'),
              Third: ref('A', './ext.json'),
            }),
            'ext.json': document({
              A: object({ b: ref('B') }),
              B: object({ a: ref('A') }),
            }),
          },
          circular,
        );
        const cut = ref('A', `${baseURI}ext.json`);
        const a = object({ b: object({ a: cut }) });

        assert.deepEqual(actual.First, a);
        assert.deepEqual(actual.Third, a);
        // B was already cut while resolving First
        assert.deepEqual(actual.Second, object({ a: cut }));
      });

      specify('should point a cycle through the entry document at it', async function () {
        const actual = await run(
          {
            'root.json': document({ A: ref('B', './ext.json') }),
            'ext.json': document({ B: object({ back: ref('A', './root.json') }) }),
          },
          circular,
        );

        const entry = absoluteEntryReferences ? `${baseURI}root.json` : '';

        assert.deepEqual(actual, { A: object({ back: ref('A', entry) }) });
      });

      specify('should point a cycle through nested directories at its document', async function () {
        const documents = (root: Record<string, unknown>) => ({
          'root.json': document(root),
          'nested/b.json': document({ B: object({ d: ref('D', './c/d.json') }) }),
          'nested/c/d.json': document({ D: object({ b: ref('B', '../b.json') }) }),
        });

        // the cycle is closed by `./c/d.json` first, then by `../b.json`
        const down = await run(documents({ Down: ref('D', './nested/c/d.json') }), circular);
        const up = await run(documents({ Up: ref('B', './nested/b.json') }), circular);

        assert.deepEqual(
          down.Down,
          object({ b: object({ d: ref('D', `${baseURI}nested/c/d.json`) }) }),
        );
        assert.deepEqual(up.Up, object({ d: object({ b: ref('B', `${baseURI}nested/b.json`) }) }));
      });
    });
  });
};

/**
 * Behavior of `resolve.internal: false` for Reference Objects other than Schema Objects, shared by
 * the OpenAPI 3.x strategies.
 */
export const specifyResolveInternalReferenceObjects = ({
  mediaType,
  openapi,
}: {
  readonly mediaType: string;
  readonly openapi: string;
}) => {
  const document = (components: Record<string, unknown>) => ({
    openapi,
    info: { title: 't', version: '1' },
    paths: {},
    components,
  });
  const ref = (section: string, name: string, file = '') => ({
    $ref: `${file}#/components/${section}/${name}`,
  });

  specify('should resolve local Parameter and Response Object references', async function () {
    const actual = await dereferenceDocuments(
      {
        'root.json': document({
          parameters: { External: ref('parameters', 'Alias', './ext.json') },
          responses: { External: ref('responses', 'Alias', './ext.json') },
        }),
        'ext.json': document({
          parameters: { Alias: ref('parameters', 'Id'), Id: { in: 'query', name: 'id' } },
          responses: { Alias: ref('responses', 'Ok'), Ok: { description: 'ok' } },
        }),
      },
      { mediaType },
    );
    assertLocalRefsResolve(actual);

    assert.deepEqual(actual.components, {
      parameters: { External: { in: 'query', name: 'id' } },
      responses: { External: { description: 'ok' } },
    });
  });

  specify('should resolve kept references in a later internal pass', async function () {
    const [first, second] = await dereferenceDocumentsTwice(
      {
        'root.json': document({
          schemas: { Tag: { type: 'string' }, Local: ref('schemas', 'Tag') },
        }),
      },
      { mediaType },
      { internal: true },
    );

    assert.deepEqual(first.components.schemas.Local, ref('schemas', 'Tag'));
    assert.deepEqual(second.components.schemas.Local, { type: 'string' });
  });

  specify('should point a cycle of references at the imported document', async function () {
    const actual = await dereferenceDocuments(
      {
        'root.json': document({ schemas: { External: ref('schemas', 'A', './ext.json') } }),
        'ext.json': document({ schemas: { A: ref('schemas', 'B'), B: ref('schemas', 'A') } }),
      },
      { mediaType },
    );

    assert.deepEqual(actual.components, {
      schemas: { External: ref('schemas', 'A', `${baseURI}ext.json`) },
    });
  });
};

/**
 * Behavior of `resolve.internal: false` for Path Item Objects, shared by the OpenAPI 3.x strategies.
 */
export const specifyResolveInternalPathItems = ({
  mediaType,
  openapi,
}: {
  readonly mediaType: string;
  readonly openapi: string;
}) => {
  const document = (fields: Record<string, unknown>) => ({
    openapi,
    info: { title: 't', version: '1' },
    ...fields,
  });

  // OpenAPI 3.0 has no `components.pathItems`
  const isComponent = !openapi.startsWith('3.0');
  const location = isComponent ? 'components/pathItems' : 'x-items';
  const items = (Item: unknown) =>
    isComponent ? { components: { pathItems: { Item } } } : { 'x-items': { Item } };

  (['ignore', 'replace'] as const).forEach((circular) => {
    specify(
      `should point a recursive imported Path Item at its document when circular is ${circular}`,
      async function () {
        const pathItem = { $ref: `./ext.json#/${location}/Item` };
        const actual = await dereferenceDocuments(
          {
            'root.json': document({ paths: { '/a': pathItem, '/b': pathItem } }),
            'ext.json': document({
              paths: {},
              ...items({
                get: { callbacks: { c: { '{u}': { $ref: `#/${location}/Item` } } } },
              }),
            }),
          },
          { mediaType, circular },
        );
        const expected = {
          get: { callbacks: { c: { '{u}': { $ref: `${baseURI}ext.json#/${location}/Item` } } } },
        };

        assert.deepEqual(actual.paths, { '/a': expected, '/b': expected });
      },
    );
  });
};

/**
 * Behavior of `resolve.internal: false` for `$ref` siblings, shared by the OpenAPI 3.1 and 3.2
 * strategies.
 */
export const specifyResolveInternalSiblings = ({
  mediaType,
  openapi,
}: {
  readonly mediaType: string;
  readonly openapi: string;
}) => {
  const document = (fields: Record<string, unknown>) => ({
    openapi,
    info: { title: 't', version: '1' },
    ...fields,
  });

  specify('should resolve siblings of a recursive $ref', async function () {
    const node = { $ref: '#/components/schemas/Node' };
    const actual = await dereferenceDocuments(
      {
        'root.json': document({
          components: { schemas: { External: { $ref: './ext.json#/components/schemas/Node' } } },
        }),
        'ext.json': document({
          components: {
            schemas: {
              Node: {
                properties: {
                  next: { ...node, properties: { name: { $ref: '#/components/schemas/Name' } } },
                },
              },
              Name: { type: 'string' },
            },
          },
        }),
      },
      { mediaType },
    );
    assertLocalRefsResolve(actual);

    assert.deepEqual(actual.components.schemas.External, {
      properties: {
        next: {
          $ref: `${baseURI}ext.json#/components/schemas/Node`,
          properties: { name: { type: 'string' } },
        },
      },
    });
  });
};

/**
 * Behavior of `resolve.internal: false` for Message Objects, shared by the AsyncAPI strategies.
 */
export const specifyResolveInternalMessages = ({
  mediaType,
  asyncapi,
}: {
  readonly mediaType: string;
  readonly asyncapi: string;
}) => {
  const document = (components: Record<string, unknown>) => ({
    asyncapi,
    info: { title: 't', version: '1' },
    channels: {},
    components,
  });

  specify('should resolve local references in an imported message', async function () {
    const actual = await dereferenceDocuments(
      {
        'root.json': document({
          messages: { External: { $ref: './ext.json#/components/messages/Alias' } },
        }),
        'ext.json': document({
          messages: {
            Alias: { $ref: '#/components/messages/Message' },
            Message: { payload: { $ref: '#/components/schemas/Payload' } },
          },
          schemas: { Payload: { type: 'string' } },
        }),
      },
      { mediaType },
    );
    assertLocalRefsResolve(actual);

    assert.deepEqual(actual.components.messages, {
      External: { payload: { type: 'string' } },
    });
  });
};

/**
 * Behavior of `resolve.internal: false` with `internalScope: 'entry'`, shared by the OpenAPI 2.0
 * and 3.0 strategies.
 */
export const specifyResolveInternalEntryScope = ({
  mediaType,
  document,
  location,
  strategy,
}: SpecifyResolveInternalOptions & { readonly strategy: string }) => {
  const ref = (name: string, file = '') => ({ $ref: `${file}#/${location.join('/')}/${name}` });
  const object = (properties: Record<string, unknown>) => ({ type: 'object', properties });
  const strategyOpts = { [strategy]: { internalScope: 'entry' } };
  const schemasOf = (value: any) => location.reduce((acc, token) => acc[token], value);
  const recursive = {
    'root.json': document({ External: ref('Node', './ext.json') }),
    'ext.json': document({ Node: object({ next: ref('Node') }) }),
  };
  const cut = (name: string) => ref(name, `${baseURI}ext.json`);

  (['ignore', 'replace'] as const).forEach((circular) => {
    context(`and circular is ${circular}`, function () {
      specify('should point a recursive imported schema at its document', async function () {
        const actual = await dereferenceDocuments(recursive, {
          mediaType,
          circular,
          strategyOpts,
        });

        assert.deepEqual(schemasOf(actual), { External: object({ next: cut('Node') }) });
      });

      specify('should handle mutually recursive imported schemas', async function () {
        const actual = await dereferenceDocuments(
          {
            'root.json': document({
              First: ref('A', './ext.json'),
              Second: ref('B', './ext.json'),
            }),
            'ext.json': document({ A: object({ b: ref('B') }), B: object({ a: ref('A') }) }),
          },
          { mediaType, circular, strategyOpts },
        );

        assert.deepEqual(schemasOf(actual), {
          First: object({ b: object({ a: cut('A') }) }),
          Second: object({ a: cut('A') }),
        });
      });
    });
  });

  specify('should keep a reference back into the entry document as written', async function () {
    const actual = await dereferenceDocuments(
      {
        'root.json': document({ A: ref('B', './ext.json') }),
        'ext.json': document({ B: object({ back: ref('A', './root.json'), self: ref('B') }) }),
      },
      { mediaType, strategyOpts },
    );

    assert.deepEqual(schemasOf(actual), {
      A: object({ back: ref('A', './root.json'), self: cut('B') }),
    });
  });

  [false, true].forEach((internal) => {
    specify(
      `should not expand a rewritten reference in a later pass when internal is ${internal}`,
      async function () {
        const [first, second] = await dereferenceDocumentsTwice(
          recursive,
          { mediaType, strategyOpts },
          { internal },
        );

        assert.deepEqual(second, first);
      },
    );
  });
};

/**
 * Behavior of local `$id` and `$anchor` references inside imported JSON Schema 2020-12 schemas.
 */
export const specifyResolveInternalIdentifiers = ({
  mediaType,
  document,
  location,
}: SpecifyResolveInternalOptions) => {
  const run = async (documents: Documents) => {
    const actual = await dereferenceDocuments(documents, { mediaType });
    assertLocalRefsResolve(actual);
    return location.reduce((acc, token) => acc[token], actual);
  };
  const ref = (name: string, file = '') => ({ $ref: `${file}#/${location.join('/')}/${name}` });

  specify('should resolve local $id and $anchor references of imported schemas', async function () {
    const $id = 'https://example.test/schemas/holder';
    const actual = await run({
      'root.json': document({
        Anchor: { $anchor: 'tag', type: 'integer' },
        WithId: ref('WithId', './ext.json'),
        WithAnchor: ref('WithAnchor', './ext.json'),
        Local: { $ref: '#tag' },
      }),
      'ext.json': document({
        WithId: {
          $id,
          $defs: { name: { type: 'string' } },
          properties: { name: { $ref: '#/$defs/name' } },
        },
        WithAnchor: { properties: { tag: { $ref: '#tag' } } },
        Anchor: { $anchor: 'tag', type: 'string' },
      }),
    });

    assert.deepEqual(actual, {
      Anchor: { $anchor: 'tag', type: 'integer' },
      WithId: {
        $id,
        $defs: { name: { type: 'string' } },
        properties: { name: { type: 'string' } },
      },
      WithAnchor: { properties: { tag: { $anchor: 'tag', type: 'string' } } },
      Local: { $ref: '#tag' },
    });
  });

  specify('should keep a cycle back into the entry document under an $id', async function () {
    const $id = 'https://example.test/alias';
    const actual = await run({
      'root.json': document({ Imported: { $id, ...ref('Node', './ext.json') } }),
      'ext.json': document({
        Node: { type: 'object', properties: { back: ref('Imported', './root.json') } },
      }),
    });

    assert.deepEqual(actual.Imported, {
      $id,
      type: 'object',
      properties: { back: ref('Imported', `${baseURI}root.json`) },
    });
  });

  specify(
    'should keep a cycle resolvable when the schema is reused under an $id',
    async function () {
      const $id = 'https://example.test/alias/schema';
      const actual = await run({
        'root.json': document({
          Plain: ref('Node', './ext.json'),
          Aliased: { $id, ...ref('Node', '../ext.json') },
        }),
        'ext.json': document({
          Node: { type: 'object', properties: { back: ref('Plain', './root.json') } },
        }),
      });
      const back = ref('Plain', `${baseURI}root.json`);

      assert.deepEqual(actual.Plain.properties.back, back);
      assert.deepEqual(actual.Aliased.properties.back, back);
    },
  );

  specify('should keep a cycle back into the entry document below an $id', async function () {
    const $id = 'https://example.test/alias';
    const actual = await run({
      'root.json': document({
        Imported: { $id, properties: { node: ref('Node', './ext.json') } },
      }),
      'ext.json': document({
        Node: { type: 'object', properties: { back: ref('Imported', './root.json') } },
      }),
    });

    assert.deepEqual(actual.Imported.properties.node, {
      type: 'object',
      properties: { back: ref('Imported', `${baseURI}root.json`) },
    });
  });
};

/**
 * Behavior of `resolve.internal: false` for Example Objects, shared by the OpenAPI 3.x strategies.
 */
export const specifyResolveInternalExamples = ({
  mediaType,
  openapi,
}: {
  readonly mediaType: string;
  readonly openapi: string;
}) => {
  const document = (components: Record<string, unknown>) => ({
    openapi,
    info: { title: 't', version: '1' },
    components,
  });
  const response = (example: unknown) => ({
    description: 'ok',
    content: { 'application/json': { examples: { example } } },
  });
  const documents = () => ({
    'root.json': document({
      responses: { External: { $ref: './ext.json#/components/responses/Response' } },
    }),
    'ext.json': document({ responses: { Response: response({ externalValue: '#' }) } }),
  });
  const rewritten = { externalValue: `${baseURI}ext.json#` };

  specify('should point a self-referencing externalValue at its document', async function () {
    const actual = await dereferenceDocuments(documents(), { mediaType });

    assert.deepEqual(actual.components.responses.External, response(rewritten));
  });

  specify('should keep it rewritten in a later pass', async function () {
    const [first, again] = await dereferenceDocumentsTwice(
      documents(),
      { mediaType },
      { internal: true },
    );

    assert.deepEqual(again, first);
  });

  specify(
    'should throw on a self-referencing externalValue when circular is error',
    async function () {
      try {
        await dereferenceDocuments(documents(), { mediaType, circular: 'error' });
        assert.fail('should throw DereferenceError');
      } catch (error: any) {
        assert.strictEqual(error.cause.cause.message, 'Circular reference detected');
      }
    },
  );

  specify('should pass a self-referencing externalValue to circularReplacer', async function () {
    const actual = await dereferenceDocuments(documents(), { mediaType, circular: 'replace' });

    assert.deepEqual(
      actual.components.responses.External,
      response({ $ref: `${baseURI}ext.json#` }),
    );
  });
};

/**
 * A reference returned by `circularReplacer` is not followed by a later pass.
 */
export const specifyResolveInternalReplacement = ({
  mediaType,
  document,
  location,
  createReference,
}: SpecifyResolveInternalOptions & { readonly createReference: ($ref: string) => unknown }) => {
  const ref = (file = '') => ({ $ref: `${file}#/${location.join('/')}/Node` });

  [false, true].forEach((internal) => {
    specify(
      `should not follow a replacement in a later pass with internal ${internal}`,
      async function () {
        const [first, again] = await dereferenceDocumentsTwice(
          {
            'root.json': document({ External: ref('./ext.json') }),
            'ext.json': document({ Node: { type: 'object', properties: { next: ref() } } }),
          },
          {
            mediaType,
            circular: 'replace',
            circularReplacer: (refElement: RefElement) =>
              createReference(toValue(refElement.meta.get('$ref')) as string),
          },
          { internal },
        );

        assert.deepEqual(again, first);
      },
    );
  });
};
