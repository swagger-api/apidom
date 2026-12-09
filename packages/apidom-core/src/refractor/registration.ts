import {
  Element,
  ArraySlice,
  ObjectElement,
  ArrayElement,
  StringElement,
  BooleanElement,
  NullElement,
  NumberElement,
  LinkElement,
  RefElement,
} from 'minim';

import AnnotationElement from '../elements/Annotation.ts';
import CommentElement from '../elements/Comment.ts';
import ParseResultElement from '../elements/ParseResult.ts';
import { createRefractor } from './index.ts';

/**
 * Integers outside the safe integer range are stored as `bigint` NumberElement content to avoid
 * precision loss. minim's Element content setter rejects `bigint` and its refract function leaves
 * `bigint` unwrapped, so both are widened here. `toValue` keeps returning a `number`, so plain
 * JavaScript consumers are unaffected; the JSON and YAML serializers keep the exact value.
 */
const contentDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'content');
if (contentDescriptor?.set) {
  const { set } = contentDescriptor;
  Object.defineProperty(Element.prototype, 'content', {
    ...contentDescriptor,
    set(this: Element & { _content: unknown }, value: unknown) {
      if (typeof value === 'bigint') {
        // eslint-disable-next-line no-underscore-dangle
        this._content = value;
      } else {
        set.call(this, value);
      }
    },
  });
}

const { refract } = Element.prototype as unknown as { refract: (value: unknown) => unknown };
const refractBigInt = (value: unknown): unknown =>
  typeof value === 'bigint' ? new NumberElement(value as unknown as number) : refract(value);
(Element.prototype as unknown as { refract: typeof refractBigInt }).refract = refractBigInt;
(ArraySlice.prototype as unknown as { refract: typeof refractBigInt }).refract = refractBigInt;

const { toValue } = NumberElement.prototype;
NumberElement.prototype.toValue = function toNumberValue(this: NumberElement) {
  const value = toValue.call(this);
  return typeof value === 'bigint' ? Number(value) : value;
};

ObjectElement.refract = createRefractor(ObjectElement);
ArrayElement.refract = createRefractor(ArrayElement);
StringElement.refract = createRefractor(StringElement);
BooleanElement.refract = createRefractor(BooleanElement);
NullElement.refract = createRefractor(NullElement);
NumberElement.refract = createRefractor(NumberElement);
LinkElement.refract = createRefractor(LinkElement);
RefElement.refract = createRefractor(RefElement);

AnnotationElement.refract = createRefractor(AnnotationElement);
CommentElement.refract = createRefractor(CommentElement);
ParseResultElement.refract = createRefractor(ParseResultElement);

export {
  ObjectElement,
  ArrayElement,
  StringElement,
  BooleanElement,
  NullElement,
  NumberElement,
  LinkElement,
  RefElement,
  AnnotationElement,
  CommentElement,
  ParseResultElement,
};
