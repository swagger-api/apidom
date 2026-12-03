import { isString } from 'ramda-adjunct';
import { ArraySlice, Element, filter, ObjectElement, toValue } from '@swagger-api/apidom-core';

/**
 * Determines the base URI used to resolve references: the one given by the context,
 * otherwise the URL of the first server of the document.
 */
// eslint-disable-next-line import/prefer-default-export
export const getBaseURI = (api: ObjectElement, contextBaseURI?: string): string | undefined => {
  let baseURI: string | undefined = '/foo';

  const servers: ArraySlice = filter((el: Element) => {
    return toValue(el.classes).includes('servers');
  }, api);

  // TODO (francesco.tumanischvili@smartbear.com): this needs to be replaced by good metadata ('serverURL' to URLS and/or adapter/plugin
  if (servers && !servers.isEmpty) {
    const serversValue = toValue(servers.first);
    // OAS
    if (Array.isArray(serversValue)) {
      if (!servers.isEmpty) {
        const firstServer = serversValue[0];
        baseURI = firstServer.url;
      }
      // ASYNC
    } else if (Object.keys(serversValue).length > 0) {
      const firstServer = serversValue[Object.keys(serversValue)[0]];
      baseURI = firstServer.url;
    }
  }

  return isString(contextBaseURI) ? contextBaseURI : baseURI;
};
