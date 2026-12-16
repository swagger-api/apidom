import fs from 'node:fs';
import path from 'node:path';
import { assert } from 'chai';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Diagnostic, DiagnosticSeverity } from 'vscode-languageserver-types';
import { fileURLToPath } from 'node:url';

import getLanguageService from '../src/apidom-language-service.ts';
import {
  type LanguageService,
  type LanguageServiceContext,
  type ValidationContext,
} from '../src/apidom-language-types.ts';
import { metadata } from './metadata.ts';
import { logPerformance, logLevel } from './test-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures', 'yaml-anchors-aliases');

describe('apidom-ls-yaml-anchors-aliases', function () {
  const context: LanguageServiceContext = {
    metadata: metadata(),
    performanceLogs: logPerformance,
    logLevel,
  };
  const validationContext: ValidationContext = {
    comments: DiagnosticSeverity.Error,
    maxNumberOfProblems: 100,
    relatedInformation: false,
  };
  let languageService: LanguageService;

  beforeEach(function () {
    languageService = getLanguageService(context);
  });

  afterEach(function () {
    languageService.terminate();
  });

  it('should validate aliased content like any other content', async function () {
    const specString = fs
      .readFileSync(path.join(fixturePath, 'openapi-3-0-anchors-aliases.yaml'))
      .toString();
    const doc = TextDocument.create('foo://bar/anchors-aliases.yaml', 'yaml', 0, specString);

    const result = await languageService.doValidation(doc, validationContext);

    assert.deepEqual(result, [] as Diagnostic[]);
  });

  it('should report an aliased value of wrong type at the alias', async function () {
    const specString = [
      'openapi: 3.0.4',
      'x-tags: &tags [a, b]',
      'info:',
      '  title: Aliases',
      '  version: 1.0.0',
      '  description: *tags',
      'paths: {}',
    ].join('\n');
    const doc = TextDocument.create('foo://bar/wrong-type.yaml', 'yaml', 0, specString);

    const result = await languageService.doValidation(doc, validationContext);

    assert.lengthOf(result, 1);
    assert.strictEqual(result[0].message, 'description must be a string');
    assert.deepEqual(result[0].range, {
      start: { line: 5, character: 15 },
      end: { line: 5, character: 20 },
    });
  });

  it('should report an unresolved alias at the alias', async function () {
    const specString = [
      'openapi: 3.0.4',
      'info:',
      '  title: Aliases',
      '  version: 1.0.0',
      '  description: *missing',
      'paths: {}',
    ].join('\n');
    const doc = TextDocument.create('foo://bar/unresolved.yaml', 'yaml', 0, specString);

    const result = await languageService.doValidation(doc, validationContext);

    assert.deepEqual(result, [
      {
        range: { start: { line: 4, character: 15 }, end: { line: 4, character: 23 } },
        message: 'Unresolved alias "*missing"',
        severity: DiagnosticSeverity.Error,
        code: 0,
        source: 'syntax',
      },
    ] as Diagnostic[]);
  });
});
