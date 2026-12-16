// keeps the aliased document under the default alias expansion limit (10000 nodes)
const DEFAULT_SCHEMA_COUNT = 20;
const METHODS = ['get', 'put', 'post', 'patch', 'delete'];

const indent = (text: string, spaces: number) =>
  text
    .split('\n')
    .map((line) => `${' '.repeat(spaces)}${line}`)
    .join('\n');

const schemaBody = (index: number) =>
  [
    'type: object',
    `description: Schema ${index}`,
    'required: [id, name]',
    'properties:',
    '  id:',
    '    type: integer',
    '    format: int64',
    '  name:',
    '    type: string',
    '  tags:',
    '    type: array',
    '    items:',
    '      type: string',
  ].join('\n');

/**
 * Generates the same OpenAPI document in two shapes: schemas referenced
 * via YAML aliases, or with every alias replaced by the schema body.
 */
const generateAliasesSource = ({
  expanded,
  schemaCount = DEFAULT_SCHEMA_COUNT,
}: {
  expanded: boolean;
  schemaCount?: number;
}): string => {
  const indices = Array.from({ length: schemaCount }, (_, index) => index);

  const schemas = indices
    .map((index) =>
      expanded
        ? `    Schema${index}:\n${indent(schemaBody(index), 6)}`
        : `    Schema${index}: &s${index}\n${indent(schemaBody(index), 6)}`,
    )
    .join('\n');

  const paths = indices
    .map((index) => {
      const schema = expanded ? `\n${indent(schemaBody(index), 16)}` : ` *s${index}`;
      const operations = METHODS.map(
        (method) => `    ${method}:
      responses:
        '200':
          description: OK
          content:
            application/json:
              schema:${schema}`,
      ).join('\n');
      return `  /resource${index}:\n${operations}`;
    })
    .join('\n');

  return `openapi: 3.1.0
info:
  title: Aliases benchmark
  version: 1.0.0
components:
  schemas:
${schemas}
paths:
${paths}
`;
};

export default generateAliasesSource;
