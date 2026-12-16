import { pick } from 'ramda';
import { ParseResultElement } from '@swagger-api/apidom-core';
import {
  parse,
  mediaTypes as OpenAPI3_2MediaTypes,
  detect,
} from '@swagger-api/apidom-parser-adapter-openapi-yaml-3-2';

import ParserError from '../../../errors/ParserError.ts';
import Parser, { ParserOptions } from '../Parser.ts';
import File from '../../../File.ts';

export type { default as Parser, ParserOptions } from '../Parser.ts';
export type { default as File, FileOptions } from '../../../File.ts';

/**
 * @public
 */
/* eslint-disable @typescript-eslint/naming-convention */
export interface OpenAPIYAML3_2ParserOptions extends Omit<ParserOptions, 'name'> {
  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  readonly maxAliasExpansion?: number;
}

/**
 * @public
 */
class OpenAPIYAML3_2Parser extends Parser {
  public syntacticAnalysis?: 'direct' | 'indirect';

  public refractorOpts!: object;

  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  public maxAliasExpansion?: number;

  constructor(options?: OpenAPIYAML3_2ParserOptions) {
    const {
      fileExtensions = [],
      maxAliasExpansion,
      mediaTypes = OpenAPI3_2MediaTypes,
      ...rest
    } = options ?? {};

    super({ ...rest, name: 'openapi-yaml-3-2', fileExtensions, mediaTypes });
    this.maxAliasExpansion = maxAliasExpansion;
  }

  async canParse(file: File): Promise<boolean> {
    const hasSupportedFileExtension =
      this.fileExtensions.length === 0 ? true : this.fileExtensions.includes(file.extension);
    const hasSupportedMediaType = this.mediaTypes.includes(file.mediaType);

    if (!hasSupportedFileExtension) return false;
    if (hasSupportedMediaType) return true;
    if (!hasSupportedMediaType) {
      return detect(file.toString());
    }
    return false;
  }

  async parse(file: File): Promise<ParseResultElement> {
    const source = file.toString();

    try {
      const parserOpts = pick(
        ['sourceMap', 'maxAliasExpansion', 'syntacticAnalysis', 'refractorOpts'],
        this,
      );
      return await parse(source, parserOpts);
    } catch (error: unknown) {
      throw new ParserError(`Error parsing "${file.uri}"`, { cause: error });
    }
  }
}
/* eslint-enable @typescript-eslint/naming-convention */

export default OpenAPIYAML3_2Parser;
