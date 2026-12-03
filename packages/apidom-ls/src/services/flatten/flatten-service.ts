import { TextDocument } from 'vscode-languageserver-textdocument';
import { ObjectElement, toJSON, toString, toYAML } from '@swagger-api/apidom-core';
import { flattenApiDOM } from '@swagger-api/apidom-reference';

import { FlattenContext, Format, LanguageSettings } from '../../apidom-language-types.ts';
import { parse } from '../../parser-factory.ts';
import { isJsonDoc } from '../../utils/utils.ts';
import { getBaseURI } from '../deref/util.ts';

export interface FlattenService {
  doFlatten(textDocument: TextDocument, flattenContext?: FlattenContext): Promise<string>;

  configure(settings?: LanguageSettings): void;
}

export class DefaultFlattenService implements FlattenService {
  private settings: LanguageSettings | undefined;

  public configure(settings?: LanguageSettings): void {
    this.settings = settings;
  }

  public async doFlatten(
    textDocument: TextDocument,
    flattenContext?: FlattenContext,
  ): Promise<string> {
    const context = !flattenContext ? this.settings?.flattenContext : flattenContext;
    const text: string = textDocument.getText();

    const textFormat = (await isJsonDoc(text)) ? Format.JSON : Format.YAML;

    const result = await parse(
      text,
      this.settings?.metadata?.metadataMaps,
      false,
      false,
      false,
      this.settings?.defaultContentLanguage,
    );

    const api = <ObjectElement>result.api;

    // no API document has been parsed
    if (api === undefined) return '';

    const baseURI = getBaseURI(api, context?.baseURI);
    const format =
      typeof context?.format !== 'undefined' && context.format in Format
        ? context.format
        : textFormat;

    const flattened = await flattenApiDOM(api, {
      resolve: {
        baseURI,
        resolverOpts: {
          fileAllowList: ['*'],
        },
      },
      flatten: {
        strategyOpts: {
          skipMatches: context?.skipMatches ?? false,
          flattenComposedSchemas: context?.flattenComposedSchemas ?? false,
        },
      },
    });

    return format === Format.JSON
      ? toJSON(flattened, undefined, 2)
      : format === Format.YAML
        ? toYAML(flattened)
        : toString(flattened);
  }
}
