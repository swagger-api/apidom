import { pick } from 'ramda';
import { ParseResultElement } from '@swagger-api/apidom-core';
import {
  parse,
  mediaTypes as JSONSchema2020_12MediaTypes,
  detect,
} from '@swagger-api/apidom-parser-adapter-json-schema-yaml-2020-12';

import ParserError from '../../../errors/ParserError.ts';
import Parser, { ParserOptions } from '../Parser.ts';
import File from '../../../File.ts';

export type { default as Parser, ParserOptions } from '../Parser.ts';
export type { default as File, FileOptions } from '../../../File.ts';

/**
 * @public
 */
/* eslint-disable @typescript-eslint/naming-convention */
export interface JSONSchemaYAML2020_12ParserOptions extends Omit<ParserOptions, 'name'> {
  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  readonly maxAliasExpansion?: number;
  /**
   * Whether to detect a JSON Schema 2020-12 document by its content when the file's media type
   * is not one of `mediaTypes`. Defaults to `true`.
   */
  readonly detectContent?: boolean;
}

/**
 * Parser for JSON Schema 2020-12 documents in YAML format.
 *
 * @public
 */
class JSONSchemaYAML2020_12Parser extends Parser {
  public refractorOpts!: object;

  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  public maxAliasExpansion?: number;

  /**
   * Whether to detect a JSON Schema 2020-12 document by its content when the file's media type
   * is not one of `mediaTypes`.
   */
  public detectContent: boolean;

  constructor(options?: JSONSchemaYAML2020_12ParserOptions) {
    const {
      fileExtensions = [],
      maxAliasExpansion,
      mediaTypes = JSONSchema2020_12MediaTypes,
      detectContent = true,
      ...rest
    } = options ?? {};

    super({ ...rest, name: 'json-schema-yaml-2020-12', fileExtensions, mediaTypes });
    this.maxAliasExpansion = maxAliasExpansion;
    this.detectContent = detectContent;
  }

  async canParse(file: File): Promise<boolean> {
    const hasSupportedFileExtension =
      this.fileExtensions.length === 0 ? true : this.fileExtensions.includes(file.extension);
    const hasSupportedMediaType = this.mediaTypes.includes(file.mediaType);

    if (!hasSupportedFileExtension) return false;
    if (hasSupportedMediaType) return true;
    if (!hasSupportedMediaType && this.detectContent) {
      return detect(file.toString());
    }
    return false;
  }

  async parse(file: File): Promise<ParseResultElement> {
    const source = file.toString();

    try {
      const parserOpts = pick(['sourceMap', 'maxAliasExpansion', 'refractorOpts'], this);
      return await parse(source, parserOpts);
    } catch (error: unknown) {
      throw new ParserError(`Error parsing "${file.uri}"`, { cause: error });
    }
  }
}
/* eslint-enable @typescript-eslint/naming-convention */

export default JSONSchemaYAML2020_12Parser;
