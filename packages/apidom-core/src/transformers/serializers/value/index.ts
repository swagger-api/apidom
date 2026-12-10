import {
  Element,
  BooleanElement,
  NumberElement,
  StringElement,
  ArrayElement,
  ObjectElement,
  MemberElement,
  NullElement,
  RefElement,
  LinkElement,
} from 'minim';

import { visit } from './visitor.ts';
import EphemeralArray from './ast/ephemeral-array.ts';
import EphemeralObject from './ast/ephemeral-object.ts';
import {
  isElement,
  isBooleanElement,
  isNumberElement,
  isStringElement,
  isNullElement,
} from '../../../predicates/index.ts';

/**
 * Content of a NumberElement can be another Element, e.g. `NumberElement.refract(element)`.
 * Nested NumberElements are unwrapped, so `bigint` is preserved at the primitive leaf.
 */
const serializeExactNumber = (element: NumberElement): number | bigint => {
  let content = element.content as unknown;

  while (isNumberElement(content)) {
    content = content.content;
  }

  return isElement(content) ? content.toValue() : (content as number | bigint);
};

/* eslint-disable class-methods-use-this */

class Visitor {
  public readonly ObjectElement = {
    enter: (element: ObjectElement): EphemeralObject => {
      if (this.references.has(element)) {
        return this.references.get(element).toReference();
      }

      const ephemeral = new EphemeralObject(element.content);
      this.references.set(element, ephemeral);
      return ephemeral;
    },
  };

  public readonly EphemeralObject = {
    leave: (ephemeral: EphemeralObject): object => {
      return ephemeral.toObject();
    },
  };

  public readonly MemberElement = {
    enter: (element: MemberElement): [unknown, unknown] => {
      return [element.key, element.value];
    },
  };

  public readonly ArrayElement = {
    enter: (element: ArrayElement): any => {
      if (this.references.has(element)) {
        return this.references.get(element).toReference();
      }

      const ephemeral = new EphemeralArray(element.content);
      this.references.set(element, ephemeral);
      return ephemeral;
    },
  };

  public readonly EphemeralArray = {
    leave: (ephemeral: EphemeralArray): unknown[] => {
      return ephemeral.toArray();
    },
  };

  protected references: WeakMap<Element, any> = new WeakMap();

  protected readonly exact: boolean;

  constructor({ exact = false }: { exact?: boolean } = {}) {
    this.exact = exact;
  }

  public BooleanElement(element: BooleanElement): boolean {
    return element.toValue();
  }

  public NumberElement(element: NumberElement): number | bigint {
    return this.exact ? serializeExactNumber(element) : element.toValue();
  }

  public StringElement(element: StringElement): string {
    return element.toValue();
  }

  public NullElement() {
    return null;
  }

  public RefElement(element: RefElement, ...rest: unknown[]) {
    const ancestors = rest[3] as (Element | EphemeralArray | EphemeralObject)[];

    if (ancestors[ancestors.length - 1]?.type === 'EphemeralObject') {
      return Symbol.for('delete-node');
    }

    return String(element.toValue());
  }

  public LinkElement(element: LinkElement): string {
    if (isStringElement(element.href)) {
      return element.href.toValue();
    }
    return '';
  }
}

type ShortCutElementTypes = StringElement | NumberElement | BooleanElement | NullElement;

const serialize = <T extends Element | unknown>(element: T, exact: boolean): any => {
  if (!isElement(element)) return element;

  if (exact && isNumberElement(element)) {
    return serializeExactNumber(element);
  }

  // shortcut optimization for certain element types
  if (
    isStringElement(element) ||
    isNumberElement(element) ||
    isBooleanElement(element) ||
    isNullElement(element)
  ) {
    return (element as ShortCutElementTypes).toValue();
  }

  return visit(element as Exclude<T, unknown>, new Visitor({ exact }));
};

/**
 * @public
 */
const serializer = <T extends Element | unknown>(element: T): any => serialize(element, false);

/**
 * Like the default serializer, but keeps integers outside the safe integer range as `bigint`.
 * Used internally by serializers that must not lose precision.
 */
export const serializeExact = <T extends Element | unknown>(element: T): any =>
  serialize(element, true);

export default serializer;
