---
id: apidom-parser-adapter-yaml-1-2
type: module-design
status: draft
title: apidom-parser-adapter-yaml-1-2
parent: apidom-architecture
depends-on: [apidom-ast, apidom-core]
---

## Responsibility

Base YAML 1.2 parser adapter: lexical analysis (tree-sitter) and syntactic analysis of a YAML stream into generic ApiDOM. Every specification YAML adapter wraps it and forwards its parse options (everything except `refractorOpts`).

## Boundary

Depends on apidom-ast (YAML AST, schemas, reference manager) and apidom-core (elements, annotations). Only the first document of a stream becomes the parse result; later documents add one warning annotation.

## Direct and indirect analysis

The direct analysis (CST to ApiDOM) handles documents without tags, anchors or aliases and throws `FallbackNeeded` otherwise; the indirect analysis (CST to YAML AST to ApiDOM) handles the rest. Options reach both paths. Documents without anchors and aliases are not affected by alias handling.

## Anchors and aliases

- An alias resolves to the node of the most recent anchor with the same name that precedes it in the same document (YAML 1.2 §3.2.2.2, §7.1). Anchors are registered when their node is finished, so tags are already resolved and the alias holds the same value.
- Each alias position gets its own ApiDOM element tree; no element has two parents. In the YAML AST an expanded alias is a shallow copy of the anchored node that shares its children, which is safe because the YAML-AST-to-ApiDOM pass builds new elements per visit and the CST pass doesn't traverse into resolved nodes.
- Unresolved (including forward), recursive (alias inside its own anchored node) and over-limit aliases don't fail the parse: the alias text stays as a string and an `error` annotation is added (`Unresolved alias "*x"`, `Recursive alias "*x"`, `Alias expansion limit of N nodes exceeded`, the last reported once).
- `maxAliasExpansion` (default 10 000, `-1` disables) bounds the YAML nodes (scalars, mappings, sequences) that alias expansion adds per document, so nested aliases ("billion laughs") can't exhaust memory or time on untrusted input. The budget is cumulative across all aliases in the document and each alias is counted by the size of the subtree it expands to, so a small anchored node aliased many times uses its size once per alias. Once the budget is exceeded, every following alias stays a string, even one that would still fit, and the parse still succeeds with only the `error` annotation as a signal, so callers should check annotations. Disabling the limit with `-1` removes the protection against nested aliases and shouldn't be used for untrusted input. Subtree sizes are cached, so counting stays linear. apidom-reference's YAML parser plugins accept the same option.
- With source maps, the element at an alias position carries the alias's own range (diagnostics point at what the user wrote); its descendants keep the anchored content's ranges (where the text is).
- Merge keys (`<<`) are YAML 1.1 and stay ordinary keys; anchors and aliases are not re-emitted when generating YAML.
