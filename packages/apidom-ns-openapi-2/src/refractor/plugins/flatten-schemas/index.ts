import SwaggerElement from '../../../elements/Swagger.ts';
import flattenSchemas, { type FlattenSchemasOptions } from './flatten.ts';

/**
 * @public
 */
export type PluginOptions = FlattenSchemasOptions;

/**
 * Flattening of inline schemas, as swagger-parser's `flatten` option does.
 *
 * This transformation is not guided by the OpenAPI 2.0 specification.
 *
 * Inline object schemas of body parameters and responses of the operations, and inline object
 * schemas nested in properties of definitions, are moved to `definitions` and replaced with
 * references to them. Names follow swagger-parser: the schema's `title`, or e.g.
 * `inline_response_200`, `<body parameter name>`, `<Model>_<property>`. Internal references that
 * pointed into a moved schema are rewritten to its new location. Existing references are never
 * resolved.
 *
 * The returned plugin carries `pluginName: 'flatten-schemas'`, so tools that apply it themselves
 * (apidom-reference `flatten`) can recognize it in `refractorOpts.plugins`.
 *
 * NOTE: this plugin is idempotent
 * @public
 */
const plugin = (options: PluginOptions = {}) =>
  Object.assign(
    () => ({
      visitor: {
        SwaggerElement: {
          leave(element: SwaggerElement) {
            flattenSchemas(element, options);
          },
        },
      },
    }),
    { pluginName: 'flatten-schemas' },
  );

export default plugin;
