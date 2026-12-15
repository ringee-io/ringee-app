# Public API quickstart

1. Open **Integrations → Custom Integrations** in the Ringee workspace you want
   to connect. Create an integration and save its API key in your secret store.
2. Set `RINGEE_INTEGRATION_KEY` in your terminal from that store. The key starts
   with `cik_live_` and is bound to the integration's workspace.
3. Check the capabilities and read the first page of contacts.

```bash
curl --fail-with-body --silent --show-error \
  -H "X-Ringee-Api-Key: $RINGEE_INTEGRATION_KEY" \
  https://api.ringee.io/api/v1/capabilities

curl --fail-with-body --silent --show-error \
  -H "X-Ringee-Api-Key: $RINGEE_INTEGRATION_KEY" \
  'https://api.ringee.io/api/v1/contacts?page=1&limit=20'
```

You can send `Authorization: Bearer <integration key>` instead of
`X-Ringee-Api-Key`. Send one authentication header per request. Use the
capabilities response to decide which features the target deployment supports.
The contacts response includes `data`, `page`, `limit`, `total` and
`totalPages`. Pass an ID from a returned contact to
`GET /api/v1/contacts/{contactId}`.

[OpenAPI reference](../generated/openapi.json) ·
[Errors](errors.md) · [Idempotency](idempotency.md) · [Webhooks](webhooks.md)
