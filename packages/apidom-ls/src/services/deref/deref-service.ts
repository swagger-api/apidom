import { TextDocument } from 'vscode-languageserver-textdocument';
import { isString } from 'ramda-adjunct';
import {
  ArraySlice,
  Element,
  filter,
  ObjectElement,
  toJSON,
  toString,
  toYAML,
  toValue,
} from '@swagger-api/apidom-core';
import { dereferenceApiDOM, flattenApiDOM } from '@swagger-api/apidom-reference';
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

    let baseURI: string | undefined = '/foo';

    if (isString(context?.baseURI)) {
      baseURI = context?.baseURI;
    } else {
      const servers: ArraySlice = filter((el: Element) => {
        return toValue(el.classes).includes('servers');
      }, api);

      // TODO (francesco.tumanischvili@smartbear.com): this needs to be replaced by good metadata ('serverURL' to URLS and/or adapter/plugin
      if (servers && !servers.isEmpty) {
        const serversValue = toValue(servers.first);
        // OAS
        if (Array.isArray(serversValue)) {
          baseURI = serversValue[0]?.url ?? baseURI;
          // ASYNC
        } else if (Object.keys(serversValue).length > 0) {
          baseURI = serversValue[Object.keys(serversValue)[0]]?.url ?? baseURI;
        }
      }
    }
    const format =
      typeof context?.format !== 'undefined' && context.format in Format
        ? context.format
        : textFormat;

    const { referenceOptions } = this.settings ?? {};
    const resolveOptions = {
      ...referenceOptions?.resolve,
      baseURI,
      // configured resolver options are used as a whole: a file allow list is not added to them
      resolverOpts: referenceOptions?.resolve?.resolverOpts ?? { fileAllowList: ['*'] },
    };

    const targetMediaType = context?.convertJSONSchema ? conversionTarget(api) : undefined;

    if (targetMediaType !== undefined) {
      const converted = await convertApiDOM(result, {
        resolve: resolveOptions,
        parse: { ...referenceOptions?.parse },
        dereference: { ...referenceOptions?.dereference },
        convert: {
          targetMediaType,
          // the converter replaces the URL allow list of the resolver, so configured one is passed on
          httpAllowList: resolveOptions.resolverOpts.urlAllowList ?? [/^https:\/\//],
        },
      });

      api = <ObjectElement>converted.api;
    }

    let dereferenced: Element;

    if (context?.flatten) {
      const flattenContext = context.flatten === true ? {} : context.flatten;

      dereferenced = await flattenApiDOM(api, {
        resolve: resolveOptions,
        parse: { ...referenceOptions?.parse },
        dereference: { ...referenceOptions?.dereference },
        flatten: {
          ...referenceOptions?.flatten,
          strategyOpts: {
            ...referenceOptions?.flatten?.strategyOpts,
            ...flattenContext,
          },
        },
      });
    } else {
      dereferenced = await dereferenceApiDOM(api, {
        resolve: resolveOptions,
        parse: { ...referenceOptions?.parse },
        dereference: { ...referenceOptions?.dereference },
      });
    }

    return format === Format.JSON
      ? toJSON(dereferenced, undefined, 2)
      : format === Format.YAML
        ? toYAML(dereferenced)
        : toString(dereferenced);
  }
}
