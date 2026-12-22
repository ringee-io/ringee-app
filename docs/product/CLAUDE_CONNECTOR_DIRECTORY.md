# Ringee en el directorio de conectores de Claude

Ficha y respuestas del formulario para publicar el MCP de Ringee en el directorio de Claude. El envío se hace en [claude.ai/directory/manage](https://claude.ai/directory/manage), con **Submit new → MCP connector** y un plan de pago de Claude. La ficha pertenece a la cuenta desde la que se envía. Requisitos leídos el 2026-12-22 en la [guía de envío](https://claude.com/docs/connectors/building/submission), los [criterios de revisión](https://claude.com/docs/connectors/building/review-criteria) y la [política del directorio](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).

## Requisitos

| Requisito                                                        | Estado                                                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Servidor remoto por HTTPS con Streamable HTTP                    | Cumple: `https://api.ringee.io/api/mcp`                                                                        |
| OAuth 2.0 con PKCE S256, metadatos y registro del cliente        | Cumple: Clerk anuncia CIMD y registro dinámico, y el 401 apunta a los metadatos (`MCP-010`)                    |
| `title` y `readOnlyHint` o `destructiveHint` en cada herramienta | Cumple: `mcp.contract.spec.ts` impide publicar una herramienta sin título                                      |
| Nombres de 64 caracteres o menos                                 | Cumple: el más largo tiene 31                                                                                  |
| Sin argumentos ni resultados en los registros de uso             | Cumple (`MCP-008`)                                                                                             |
| Todas las herramientas probadas desde Claude                     | El paso 8 pide confirmarlo. Varias escriben datos o llaman de verdad: hacerlo en un workspace de prueba        |
| Documentación, privacidad y soporte públicos                     | [Conexión](https://docs.ringee.io/mcp/connect), [privacidad](https://www.ringee.io/privacy), `hello@ringee.io` |

## Respuestas del formulario

### 1. Connection

**Universal URL**: `https://api.ringee.io/api/mcp`

### 2. Tools

Se sincronizan solas desde el servidor. No debe aparecer ninguna marcada.

### 3. Listing

- **Server name**: Ringee
- **One-liner**: Work your outbound calls from Claude: contacts, call queues, follow-ups, analytics and AI voice agent calls.
- **Categories**: Sales & marketing, Communication, Contacts and leads
- **Documentation URL**: `https://docs.ringee.io/mcp/connect`
- **Privacy policy URL**: `https://www.ringee.io/privacy`
- **Support contact**: `hello@ringee.io`
- **URL slug**: `ringee` (permanente una vez publicado)
- **Icon**: el isotipo cuadrado de Ringee en PNG
- **Description**:

```text
Ringee is a calling platform for outbound sales teams. This connector gives Claude your Ringee workspace, so you can prepare, follow up and review your calls in a conversation.

What you can do:
- Contacts: search, create, update and annotate contacts, and find the ones who reached an outcome, such as a booked meeting or a sale.
- Calls: read your call history with outcomes, transcripts and recordings, log outcomes, and turn a list of people into a call queue you open from a link.
- Follow-up: schedule callbacks, and book, move or cancel meetings.
- Campaigns: check progress, add or remove leads, and start, pause or complete a campaign.
- Analytics: answer rate, conversions, daily activity and results per agent.
- Prospecting: search and import leads through your own Apollo or Prospeo account.
- AI voice agents: have an agent you configured in Ringee call someone, then read the summary, the transcript and the data it collected.
- Do-not-call list: check, add and remove numbers.

Safety: you sign in with your own Ringee account, and every action runs in one workspace with the role you already have there. Deleting a contact, removing a campaign lead or a do-not-call entry, and cancelling a meeting or a queued call need an explicit confirmation. AI voice agent calls are real phone calls: they use your Ringee credits and never dial a number on your do-not-call list. Only call people who agreed to it.

You need a Ringee account. Request one at https://www.ringee.io/request-demo.
```

### 4. Use cases

1. Which callbacks are due today? For each one, tell me what we discussed last time.
2. Create a call session with the contacts whose last call ended as interested, and give me the link.
3. How did our calls go in the last 30 days? Show the answer rate, the meetings booked and the best time to call.
4. Have my appointment booking agent call Ana López. Show me the agent and the number first, and start only after I confirm.

**What users need first**: A Ringee account with a verified phone number. Campaigns need an organization workspace. Lead search needs an Apollo or Prospeo account connected in Ringee. AI voice agent calls need a configured agent, a Ringee number and calling credits.

**Reads or writes data**: both.

### 5. Company

Ringee, `https://www.ringee.io`. El contacto principal recibe las preguntas de la revisión: usar un correo que se lea a diario.

### 6. Authentication

**Always required**, con **OAuth sign-in** y el registro del propio servidor. No hacen falta credenciales guardadas por Anthropic.

### 7. Data handling

- **API**: propia. La búsqueda de leads usa la cuenta de Apollo o Prospeo que conecta cada cliente.
- **Datos personales de salud**: no.
- **Contenido patrocinado**: no.

### 8. Test & launch

Confirmar solo después de haber ejecutado las 65 herramientas desde Claude. No escribir credenciales en el portal.

### 9. Compliance

| Declaración                   | Situación de Ringee                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Transacciones financieras     | Ninguna herramienta transfiere dinero ni compra créditos. `start_ai_voice_agent_call` consume saldo ya pagado, con confirmación                                                     |
| Generación de medios con IA   | Ninguna herramienta devuelve audio, imagen ni video generados. `start_ai_voice_agent_call` hace una llamada en la que habla un agente de voz: leer el texto exacto antes de aceptar |
| Datos de la conversación      | Se guarda qué herramienta se usó, si funcionó y cuánto tardó, sin argumentos ni resultados                                                                                          |
| Inyección de instrucciones    | Las descripciones solo explican la herramienta y su confirmación                                                                                                                    |
| API propia, guía y documentos | Sin excepciones                                                                                                                                                                     |

El directorio ya publica conectores que hacen llamadas con agentes de voz: [AgentPhone](https://claude.com/marketplace/connectors/agentphone), [ThunderPhone](https://claude.com/marketplace/connectors/thunderphone) y [Speko](https://claude.com/marketplace/connectors/speko). Ante una duda, preguntar a `mcp-review@anthropic.com` antes de enviar.

## Si piden cambios

Los criterios piden `destructiveHint: true` en las herramientas que "modifican o borran" datos. Ringee lo reserva para las irreversibles, así que `update_contact` o `cancel_callback` declaran `false`. Cambiarlo hace que los clientes ya conectados pidan más confirmaciones, y el control de contratos lo trata como una ruptura: requiere una decisión y su propio PR.

## Después de la aprobación

1. Pulsar **Publish** en la ficha. Aprobada no significa publicada.
2. Enlazar `https://claude.ai/directory/connectors/ringee` desde la web y la documentación, que hoy explican cómo añadir un conector personalizado.
3. Pedir la verificación de la organización en **Help and appeals → Request verified**. Exige demostrar el dominio. La etiqueta **Verified** del conector la decide Anthropic y no se solicita.
4. Tener lista una cuenta con datos de ejemplo y el teléfono ya verificado, por si un revisor la pide por correo.
5. Enviar el plugin de `packages/agent` como **Plugin bundle**. Antes, su `.mcp.json` debe dejar la URL con clave y usar `https://api.ringee.io/api/mcp` con OAuth.
6. Al añadir, renombrar o quitar una herramienta, actualizar también la ficha.
