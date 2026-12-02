import {
  Element,
  ObjectElement,
  isArrayElement,
  isMemberElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

/**
 * Keeps internal references pointing at the right element after schemas have been moved.
 *
 * Before flattening, every internal reference (`#/...`) is evaluated to the chain of elements on
 * its JSON Pointer path. After flattening, the deepest element of that chain still present in the
 * document gives its new location; an element replaced by a reference to an identical, already
 * extracted schema, or a part of it, gives the location of the corresponding element of that
 * schema, wherever it ended up. The reference is rewritten only if the location changed.
 */

type Token = string;

interface PointerStep {
  readonly element: Element;
  readonly token: Token | undefined;
}

interface TrackedReference {
  readonly holder: ObjectElement;
  readonly field: string;
  readonly original: string;
  readonly steps: PointerStep[];
}

const escapeToken = (token: Token) => token.replace(/~/g, '~0').replace(/\//g, '~1');

const unescapeToken = (token: Token) => token.replace(/~1/g, '/').replace(/~0/g, '~');

const safeDecode = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
};

/**
 * Encodes JSON Pointer tokens into a URI fragment, keeping the characters a fragment allows.
 */
export const toFragment = (tokens: Token[]): string =>
  `#${tokens.map((token) => `/${encodeURI(escapeToken(token)).replace(/#/g, '%23')}`).join('')}`;

const parseFragment = ($ref: string): Token[] | undefined => {
  if (!$ref.startsWith('#')) return undefined;
  const pointer = safeDecode($ref.slice(1));
  if (pointer === undefined) return undefined;
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return undefined; // anchors and other non-pointer fragments
  return pointer.slice(1).split('/').map(unescapeToken);
};

const child = (element: Element, token: Token): Element | undefined => {
  if (isObjectElement(element)) {
    return element.get(token);
  }
  if (isArrayElement(element) && /^(0|[1-9]\d*)$/.test(token)) {
    return element.get(Number(token));
  }
  return undefined;
};

const evaluate = (root: Element, tokens: Token[]): PointerStep[] | undefined => {
  const steps: PointerStep[] = [{ element: root, token: undefined }];
  let current: Element | undefined = root;

  for (const token of tokens) {
    current = child(current, token);
    if (current === undefined) return undefined;
    steps.push({ element: current, token });
  }

  return steps;
};

/**
 * Maps every element reachable from the root to its JSON Pointer tokens.
 */
const indexPointers = (root: Element): Map<Element, Token[]> => {
  const index = new Map<Element, Token[]>();
  const walk = (element: Element, tokens: Token[]) => {
    if (index.has(element)) return; // cyclic element graphs
    index.set(element, tokens);

    if (isObjectElement(element)) {
      element.content.forEach((member) => {
        if (!isMemberElement(member)) return;
        const key = toValue(member.key);
        if (typeof key !== 'string' || member.value === undefined) return;
        walk(member.value as Element, [...tokens, key]);
      });
    } else if (isArrayElement(element)) {
      element.content.forEach((item, i) => walk(item as Element, [...tokens, String(i)]));
    }
  };
  walk(root, []);
  return index;
};

/**
 * The elements of a schema as they were when it was extracted, by member name and array index.
 */
interface Shape {
  readonly element: Element;
  readonly members: Map<string, Shape>;
  readonly items: Shape[];
}

const shapeOf = (element: Element, ancestors: Element[] = []): Shape => {
  const shape: Shape = { element, members: new Map(), items: [] };
  if (ancestors.includes(element)) return shape; // cyclic element graphs
  ancestors.push(element);
  if (isObjectElement(element)) {
    element.content.forEach((member) => {
      if (!isMemberElement(member) || member.value === undefined) return;
      shape.members.set(String(toValue(member.key)), shapeOf(member.value as Element, ancestors));
    });
  } else if (isArrayElement(element)) {
    element.content.forEach((item) => shape.items.push(shapeOf(item as Element, ancestors)));
  }
  ancestors.pop();
  return shape;
};

/**
 * @public
 */
export interface ReferenceTracker {
  /** Records the shape of a schema at the moment it is extracted. */
  stored(element: Element): void;
  /** Records that an extracted schema was dropped in favour of an identical, retained one. */
  replaced(element: Element, retained: Element): void;
  /** Rewrites the tracked references whose target moved. */
  rewrite(): void;
}

/**
 * Starts tracking the internal references of a document before it is flattened.
 */
export const trackReferences = (
  root: Element,
  isReference: (element: Element) => boolean,
  isDiscriminator: (element: Element) => boolean,
): ReferenceTracker => {
  const tracked: TrackedReference[] = [];
  const counterparts = new Map<Element, Element>();
  const shapes = new Map<Element, Shape>();
  const seen = new Set<Element>();

  const track = (holder: ObjectElement, field: string, value: Element | undefined) => {
    if (!isStringElement(value)) return;
    const original = toValue(value) as string;
    const tokens = parseFragment(original);
    if (tokens === undefined) return;
    const steps = evaluate(root, tokens);
    if (steps === undefined) return;
    tracked.push({ holder, field, original, steps });
  };

  const collect = (element: Element) => {
    if (seen.has(element)) return;
    seen.add(element);

    if (isObjectElement(element)) {
      if (isReference(element)) {
        track(element, '$ref', element.get('$ref'));
      }
      if (isDiscriminator(element)) {
        const mapping = element.get('mapping');
        if (isObjectElement(mapping)) {
          mapping.content.forEach((member) => {
            if (!isMemberElement(member)) return;
            track(mapping, toValue(member.key) as string, member.value as Element);
          });
        }
      }
      element.content.forEach((member) => {
        if (isMemberElement(member) && member.value !== undefined) {
          collect(member.value as Element);
        }
      });
    } else if (isArrayElement(element)) {
      element.content.forEach((item) => collect(item as Element));
    }
  };
  collect(root);

  return {
    stored(element) {
      shapes.set(element, shapeOf(element));
    },
    replaced(element, retained) {
      // A schema matches the signature taken when the retained one was extracted, so it has the
      // shape the retained one had then, which is not the shape it has now: parts of it may have
      // been extracted since. Its elements correspond one to one to those of that shape.
      const pair = (dropped: Element, kept: Shape) => {
        if (counterparts.has(dropped)) return;
        counterparts.set(dropped, kept.element);
        if (isObjectElement(dropped)) {
          dropped.content.forEach((member) => {
            if (!isMemberElement(member) || member.value === undefined) return;
            const other = kept.members.get(String(toValue(member.key)));
            if (other !== undefined) pair(member.value as Element, other);
          });
        } else if (isArrayElement(dropped)) {
          dropped.content.forEach((item, i) => {
            const other = kept.items[i];
            if (other !== undefined) pair(item as Element, other);
          });
        }
      };
      pair(element, shapes.get(retained) ?? shapeOf(retained));
    },
    rewrite() {
      if (tracked.length === 0) return;
      const index = indexPointers(root);

      /** Where an element is now: its own location, or that of its retained counterpart. */
      const locate = (element: Element): Token[] | undefined => {
        const visited = new Set<Element>();
        let current: Element | undefined = element;
        while (current !== undefined && !visited.has(current)) {
          const tokens = index.get(current);
          if (tokens !== undefined) return tokens;
          visited.add(current);
          current = counterparts.get(current);
        }
        return undefined;
      };

      tracked.forEach(({ holder, field, original, steps }) => {
        for (let i = steps.length - 1; i >= 0; i -= 1) {
          const base = locate(steps[i].element);
          if (base !== undefined) {
            const rest = steps.slice(i + 1).map(({ token }) => token as Token);
            const fragment = toFragment([...base, ...rest]);
            if (JSON.stringify([...base, ...rest]) !== JSON.stringify(parseFragment(original))) {
              holder.set(field, fragment);
            }
            return;
          }
        }
      });
    },
  };
};

/**
 * `JSON.stringify(toValue(schema))`, except that a cycle (left by dereferencing circular
 * references) is written as the distance to the element it returns to, so identical cyclic
 * schemas still match.
 */
export const signature = (schema: Element): string => {
  const ancestors: Element[] = [];
  const walk = (element: Element): unknown => {
    const cycle = ancestors.lastIndexOf(element);
    if (cycle !== -1) return { $cycle: ancestors.length - cycle };
    if (isObjectElement(element)) {
      ancestors.push(element);
      const value = Object.fromEntries(
        element.content
          .filter(isMemberElement)
          .map((member) => [
            String(toValue(member.key)),
            member.value === undefined ? null : walk(member.value as Element),
          ]),
      );
      ancestors.pop();
      return value;
    }
    if (isArrayElement(element)) {
      ancestors.push(element);
      const value = element.content.map((item) => walk(item as Element));
      ancestors.pop();
      return value;
    }
    return toValue(element);
  };
  return JSON.stringify(walk(schema));
};

/**
 * Remembers the extracted schemas. Transcluding a reference (dereferencing) makes a shallow copy
 * of the referenced schema that shares its members, so a copy and its origin count as one schema:
 * a circular schema reached again through its origin is not extracted twice.
 */
export const sameSchema = (a: ObjectElement, b: ObjectElement) =>
  a === b ||
  (a.content.length === b.content.length &&
    a.content.every((member, i) => member === b.content[i]));

export const createSchemaRegistry = <T>() => {
  const byFirstMember = new Map<unknown, [ObjectElement, T][]>();
  const keyOf = (schema: ObjectElement) => (schema.content.length > 0 ? schema.content[0] : schema);
  const same = sameSchema;

  return {
    get(schema: ObjectElement): T | undefined {
      return byFirstMember.get(keyOf(schema))?.find(([known]) => same(known, schema))?.[1];
    },
    set(schema: ObjectElement, value: T) {
      const key = keyOf(schema);
      if (!byFirstMember.has(key)) byFirstMember.set(key, []);
      byFirstMember.get(key)!.push([schema, value]);
    },
  };
};
