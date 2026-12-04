import dedent from 'dedent';
import { assert } from 'chai';

import {
  from,
  toValue,
  toJSON,
  toYAML,
  toString,
  parseNumberLiteral,
  NumberElement,
  ArrayElement,
  ObjectElement,
} from '../../../src/index.ts';

const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;
const UINT64_MAX = 18446744073709551615n;

describe('serializers', function () {
  context('given integers outside the safe integer range', function () {
    context('parseNumberLiteral', function () {
      specify('should return bigint for unsafe integer literals', function () {
        assert.deepEqual(
          [
            '9223372036854775807',
            '-9223372036854775808',
            '18446744073709551615',
            '9007199254740992',
          ].map(parseNumberLiteral),
          [INT64_MAX, INT64_MIN, UINT64_MAX, 9007199254740992n],
        );
      });

      specify('should return number for safe integers and floats', function () {
        assert.deepEqual(
          ['0', '-0', '1', '9007199254740991', '-9007199254740991', '1.5', '1e3', '1e400'].map(
            parseNumberLiteral,
          ),
          [0, -0, 1, 9007199254740991, -9007199254740991, 1.5, 1000, Infinity],
        );
      });
    });

    context('from', function () {
      specify('should create NumberElement with bigint content', function () {
        const element = from(INT64_MAX);

        assert.instanceOf(element, NumberElement);
        assert.strictEqual(element.content as unknown, INT64_MAX);
      });

      specify('should refract nested bigint into NumberElement', function () {
        const element = from({ list: [INT64_MAX] }) as ObjectElement;
        const list = element.get('list') as ArrayElement;

        assert.instanceOf(list.get(0), NumberElement);
        assert.strictEqual(list.get(0).content as unknown, INT64_MAX);
      });
    });

    context('toValue', function () {
      specify('should return number', function () {
        const element = from({ max: INT64_MAX, list: [INT64_MIN, UINT64_MAX, 1] });

        assert.deepEqual(toValue(element), {
          max: Number(INT64_MAX),
          list: [Number(INT64_MIN), Number(UINT64_MAX), 1],
        });
      });

      specify('should return number from Element.toValue', function () {
        const element = new NumberElement(INT64_MAX);

        assert.strictEqual(element.toValue(), Number(INT64_MAX));
      });
    });

    context('toJSON', function () {
      const element = from({ max: INT64_MAX, list: [INT64_MIN, UINT64_MAX, 1, 'a'] });
      const expected =
        '{"max":9223372036854775807,"list":[-9223372036854775808,18446744073709551615,1,"a"]}';

      context('given native JSON.rawJSON', function () {
        before(function () {
          if (typeof (JSON as any).rawJSON !== 'function') this.skip();
        });

        specify('should serialize exactly', function () {
          assert.strictEqual(toJSON(element), expected);
        });

        specify('should support replacer', function () {
          const replacer = (key: string, value: unknown) => (key === 'list' ? undefined : value);

          assert.strictEqual(toJSON(element, replacer), '{"max":9223372036854775807}');
        });

        specify('should support space', function () {
          assert.strictEqual(
            toJSON(new ArrayElement([new NumberElement(INT64_MAX)]), undefined, 2),
            '[\n  9223372036854775807\n]',
          );
        });
      });

      context('given runtime without JSON.rawJSON', function () {
        let rawJSONDescriptor: PropertyDescriptor | undefined;

        beforeEach(function () {
          rawJSONDescriptor = Object.getOwnPropertyDescriptor(JSON, 'rawJSON');
          delete (JSON as any).rawJSON;
        });

        afterEach(function () {
          if (rawJSONDescriptor) Object.defineProperty(JSON, 'rawJSON', rawJSONDescriptor);
        });

        specify('should serialize exactly', function () {
          assert.isUndefined((JSON as any).rawJSON);
          assert.strictEqual(toJSON(element), expected);
        });

        specify('should support replacer', function () {
          const replacer = (key: string, value: unknown) =>
            typeof value === 'bigint' && value < 0n ? value * -1n : value;

          assert.strictEqual(
            toJSON(element, replacer),
            '{"max":9223372036854775807,"list":[9223372036854775808,18446744073709551615,1,"a"]}',
          );
        });

        specify('should support space', function () {
          assert.strictEqual(
            toJSON(new ArrayElement([new NumberElement(INT64_MAX)]), undefined, 2),
            '[\n  9223372036854775807\n]',
          );
        });

        specify('should serialize bigint as the only value', function () {
          assert.strictEqual(toJSON(new NumberElement(INT64_MAX)), '9223372036854775807');
        });
      });
    });

    context('toYAML', function () {
      specify('should serialize exactly', function () {
        const element = from({ max: INT64_MAX, list: [INT64_MIN] });
        const expected = dedent`
          "max": 9223372036854775807
          "list":
            - -9223372036854775808
        `;

        assert.strictEqual(toYAML(element), `\n${expected}`);
      });
    });

    context('toString', function () {
      specify('should round trip through from', function () {
        const element = from({ max: INT64_MAX, list: [INT64_MIN, UINT64_MAX, 1] });
        const refractString = toString(element);

        assert.strictEqual(
          toJSON(from(refractString)),
          '{"max":9223372036854775807,"list":[-9223372036854775808,18446744073709551615,1]}',
        );
      });
    });
  });
});
