import { TextDocument } from 'vscode-languageserver-textdocument';
import { ObjectElement, toJSON, toString, toYAML, toValue } from '@swagger-api/apidom-core';
import { dereferenceApiDOM } from '@swagger-api/apidom-reference';
import { convertApiDOM } from '@swagger-api/apidom-converter';
import {
  isOpenApi3_0Element,
  mediaTypes as openAPI3_0MediaTypes,
} from '@swagger-api/apidom-ns-openapi-3-0';
import {
  isSwaggerElement,
  mediaTypes as openAPI2MediaTypes,
} from '@swagger-api/apidom-ns-openapi-2';

import { DerefContext, Format, LanguageSettings } from '../../apidom-language-types.ts';
import { parse } from '../../parser-factory.ts';
import { isJsonDoc } from '../../utils/utils.ts';
import { getBaseURI } from './util.ts';

export interface DerefService {
  doDeref(textDocument: TextDocument, derefContext: DerefContext): Promise<string>;

  configure(settings?: LanguageSettings): void;
}

/**
 * The media type `convertJSONSchema` converts a document to: its own OpenAPI 3.0.x or 2.0 version
 * (JSON). Other documents are not converted.
 */
const conversionTarget = (api: Element): string | undefined => {
  if (isOpenApi3_0Element(api)) {
    const found = openAPI3_0MediaTypes.findBy(toValue(api.openapi), 'json');
    return found === openAPI3_0MediaTypes.unknownMediaType
      ? openAPI3_0MediaTypes.latest('json')
      : found;
  }
  if (isSwaggerElement(api)) return openAPI2MediaTypes.findBy('2.0', 'json');
  return undefined;
};

export class DefaultDerefService implements DerefService {
  private settings: LanguageSettings | undefined;

  public configure(settings?: LanguageSettings): void {
    this.settings = settings;
  }

  // eslint-disable-next-line class-methods-use-this
  public async doDeref(
    textDocument: TextDocument,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    derefContext?: DerefContext,
  ): Promise<string> {
    const context = !derefContext ? this.settings?.derefContext : derefContext;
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

    let api: ObjectElement = <ObjectElement>result.api;

    // no API document has been parsed
    if (api === undefined) return '';

    const baseURI = getBaseURI(api, context?.baseURI);
    const format =
      typeof context?.format !== 'undefined' && context.format in Format
        ? context.format
        : textFormat;

    const resolveOptions = {
      baseURI,
      resolverOpts: {
        fileAllowList: ['*'],
      },
    };

    const targetMediaType = context?.convertJSONSchema ? conversionTarget(api) : undefined;

    if (targetMediaType !== undefined) {
      const converted = await convertApiDOM(result, {
        resolve: resolveOptions,
        convert: { targetMediaType, httpAllowList: [/^https:\/\//] },
      });

      api = <ObjectElement>converted.api;
    }

    // dereference
    const dereferenced = await dereferenceApiDOM(api, {
      resolve: resolveOptions,
    });

    return format === Format.JSON
      ? toJSON(dereferenced, undefined, 2)
      : format === Format.YAML
        ? toYAML(dereferenced)
        : toString(dereferenced);
  }
}
