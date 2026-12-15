## Summary

## Verification

### Programmable operations

Complete this checklist when the PR touches the Public API, CLI or MCP.

- [ ] Updated the owning catalog entries, including policy, interface bindings and reasons for exclusions.
- [ ] Verified workspace scope, authority, confirmation and retry behavior in the owning services where applicable.
- [ ] Regenerated the contracts and references and ran `pnpm parity:check`.
- [ ] Ran the consumer contract suites and recorded any additive changes to the published contracts.
