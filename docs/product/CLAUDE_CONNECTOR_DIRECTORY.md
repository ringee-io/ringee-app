# Ringee en el directorio de conectores de Claude

> Enviado el 2026-12-22. El estado se consulta en [claude.ai/directory/manage/ringee](https://claude.ai/directory/manage/ringee).

Ficha y respuestas del formulario para publicar el MCP de Ringee en el directorio de Claude. El envío se hace en [claude.ai/directory/manage](https://claude.ai/directory/manage), con **Submit new → MCP connector** y un plan de pago de Claude. La ficha pertenece a la cuenta desde la que se envía. Requisitos leídos el 2026-12-22 en la [guía de envío](https://claude.com/docs/connectors/building/submission), los [criterios de revisión](https://claude.com/docs/connectors/building/review-criteria) y la [política del directorio](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy).

## Qué exige Anthropic sobre la otra persona de la llamada

El primer envío, con el MCP completo, se devolvió el mismo día por dos motivos: nada decía que la persona llamada supiera que habla con una IA, ni que supiera que se la graba. Las frases tienen que ser verdad, y estar en la ficha y en la descripción de la herramienta que llama. La dirección del directorio lo cumple así, sin cambiar los agentes ni el resto del producto:

- En las llamadas que lanza, el agente se presenta como "Sofia, un asistente de inteligencia artificial en una llamada grabada", con el nombre de la empresa (`AGENT-027`). Si el saludo del agente no nombra a los dos, la llamada no se hace.
- No devuelve grabaciones, transcripciones, resúmenes ni análisis de ninguna otra llamada (`MCP-011`).

## Requisitos

| Requisito                                                                      | Estado                                                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Servidor remoto por HTTPS con Streamable HTTP                                  | Cumple: `https://api.ringee.io/api/mcp/directory`                                                                         |
| OAuth 2.0 con PKCE S256, metadatos y registro del cliente                      | Cumple: Clerk anuncia CIMD y registro dinámico, y el 401 apunta a los metadatos (`MCP-010`)                               |
| `title` y `readOnlyHint` o `destructiveHint` en cada herramienta               | Cumple: `mcp.contract.spec.ts` impide publicar una herramienta sin título                                                 |
| Descripciones sin instrucciones para el modelo ni para usar otras herramientas | Cumple: lo comprueba `mcp.contract.spec.ts`. Esas pautas van en las instrucciones del servidor                            |
| Nombres de 64 caracteres o menos                                               | Cumple: el más largo tiene 31                                                                                             |
| Sin argumentos ni resultados en los registros de uso                           | Cumple (`MCP-008`)                                                                                                        |
| Todas las herramientas probadas desde Claude                                   | El paso 4 pregunta si se han ejecutado todas. Varias escriben datos o llaman de verdad: hacerlo en un workspace de prueba |
| Documentación, privacidad y soporte públicos                                   | [Conexión](https://docs.ringee.io/mcp/connect), [privacidad](https://www.ringee.io/privacy), `hello@ringee.io`            |

## Respuestas del formulario

Los siete pasos del portal a 2026-12-22. Son distintos de los que describe la guía.

### 1. Source

- **Servidor**: `https://api.ringee.io/api/mcp/directory`, la dirección que sirve lo que promete la ficha (`MCP-011`). `https://api.ringee.io/api/mcp` sigue siendo el MCP completo y no está en el directorio
- **URL configuration**: Everyone uses the same URL
- **Authentication requirement**: Always required
- **OAuth client**: Client ID Metadata Document. Clerk lo admite y evita que cada conexión registre un cliente nuevo

### 2. Content

Las herramientas se leen solas del servidor. No debe aparecer ninguna marcada. Después de cambiar una herramienta hay que desplegar y volver a conectar el servidor.

### 3. Listing

- **Name**: Ringee
- **Author**: Ringee, `https://www.ringee.io`
- **Slug**: `ringee` (no se puede cambiar una vez aprobado)
- **One-liner**: Work your outbound calls from Claude: contacts, call queues, follow-ups, analytics and AI voice agent calls.
- **Categories**: Sales and marketing, Communication, Productivity
- **Icon**: sin icono propio, como recomienda Anthropic. El directorio muestra el favicon de `ringee.io`, que es el logo
- **Documentation**: `https://docs.ringee.io/mcp/connect`
- **Support**: `https://www.ringee.io/support`
- **Privacy policy**: `https://www.ringee.io/privacy`
- **Description**:

```text
Ringee is a calling platform for outbound sales teams. This connector gives Claude your Ringee workspace, so you can prepare, follow up and review your outreach in a conversation.

What you can do:
- Contacts: search, create, update and annotate contacts, and find the ones who reached an outcome, such as a booked meeting or a sale.
- Calls: see who was called, when and with what outcome, log outcomes, and turn a list of people into a call queue you open from a link.
- Follow-up: schedule callbacks, and book, move or cancel meetings.
- Campaigns: check progress, add or remove leads, and start, pause or complete a campaign.
- Analytics: answer rate, conversions, daily activity and results per agent.
- Prospecting: search and import leads through your own Apollo or Prospeo account.
- AI voice agents: have an agent you configured in Ringee call someone, then read how the call went.
- Do-not-call list: check, add and remove numbers.

How the people called are told: every AI call started from Claude opens with the agent saying that it is an AI assistant calling for your company and that the call is recorded. If the agent's greeting cannot say so, the call is not placed. Claude never receives recordings, transcripts or summaries of any other call.

Safety: you sign in with your own Ringee account, and every action runs in one workspace with the role you already have there. Deleting a contact, removing a campaign lead or a do-not-call entry, and cancelling a meeting or a queued call need an explicit confirmation. AI calls are real phone calls: they need your approval, use your Ringee credits and never dial a number on your do-not-call list.

You need a Ringee account. Request one at https://www.ringee.io/request-demo.
```

### 4. Test & launch

| Use case                                   | Example prompt                                                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Plan the day's callbacks                   | Which callbacks are due today? For each one, tell me what we discussed last time.                              |
| Turn interested contacts into a call queue | Create a call session with the contacts whose last call ended as interested, and give me the link.             |
| Review the results of the calls            | How did our calls go in the last 30 days? Show the answer rate, the meetings booked and the best time to call. |

- **Prerequisites**: A Ringee account with a verified phone number. Campaigns need an organization workspace. Lead search needs an Apollo or Prospeo account connected in Ringee. AI voice agent calls need a configured agent, a Ringee number and calling credits.
- **Read/write capabilities**: Read and write
- **Self-tested**: marcada. Las 65 herramientas se ejecutaron desde Claude el 2026-12-22 en un workspace de Ringee. Las notas del paso 6 dicen cuáles solo se probaron hasta su rechazo

### 5. Data handling

- **API ownership**: We own the API. La búsqueda de leads usa la cuenta de Apollo o Prospeo que conecta cada cliente
- **Personal health data**: No
- **Sponsored or promoted content**: No

### 6. Compliance

- **Company**: Ringee, `https://www.ringee.io`
- **Primary contact**: un correo que se lea a diario, porque ahí llegan las preguntas de la revisión

Hay que marcar las siete declaraciones:

| Declaración                                                                                                                                 | Situación de Ringee                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I have read and understand the MCP Directory developer guidelines                                                                           | Leer la política antes de marcarla                                                                                                                                                                           |
| My server calls our own first-party APIs (or APIs we legitimately proxy with permission)                                                    | Las herramientas llaman a los servicios de Ringee. La búsqueda de leads usa la cuenta que conecta cada cliente                                                                                               |
| Does not transfer money, cryptocurrency, or other financial assets on a user's behalf                                                       | Ninguna herramienta transfiere dinero ni compra créditos. `start_ai_voice_agent_call` consume saldo ya pagado, con aprobación                                                                                |
| Does not use AI models to generate images, video, or audio                                                                                  | Las herramientas devuelven texto y, si la llamada se grabó, el enlace a la grabación. `start_ai_voice_agent_call` hace una llamada en la que habla un agente de voz con IA: contarlo en **Additional notes** |
| Tool descriptions contain no instructions about model behavior, other tools, or external instruction sources, and no hidden or encoded text | Cumple: lo comprueba `mcp.contract.spec.ts`                                                                                                                                                                  |
| Does not collect conversation data beyond what is needed for its function                                                                   | Se guarda qué herramienta se usó, si funcionó y cuánto tardó, sin argumentos ni resultados (`MCP-008`)                                                                                                       |
| Public documentation for this MCP server will be live by the publish date                                                                   | Publicada en docs.ringee.io                                                                                                                                                                                  |

**Additional notes**:

```text
This version answers the two points of the previous review.

1. AI caller announcement. start_ai_voice_agent_call is the only tool that places a call. On every call it starts, the agent's greeting introduces it as "<name>, an AI assistant on a recorded line", in the agent's language, calling from the user's company. Before dialing, the server checks that the agent's greeting says both names, and refuses the call when it does not. The listing and the tool's description say so.

2. People recorded. The greeting above tells the person that the call is recorded. get_ai_voice_agent_call returns the summary and the extracted data only of calls started that way. No other tool returns recordings, transcripts, summaries or analyses of calls.

The connector now uses its own address, https://api.ringee.io/api/mcp/directory, which serves 58 tools. The agent's voice is synthesized by our telephony provider during the call; the connector does not generate audio, images or video as content for the user.

Lead search uses the Apollo or Prospeo account that each customer connects in Ringee. Ringee accounts are created on request. Write to us and we will set up a test account with sample data.
```

El directorio ya publica conectores que hacen llamadas con agentes de voz: [AgentPhone](https://claude.com/marketplace/connectors/agentphone), [ThunderPhone](https://claude.com/marketplace/connectors/thunderphone) y [Speko](https://claude.com/marketplace/connectors/speko). Para consultar una duda antes de enviar: `mcp-review@anthropic.com`.

### 7. Review and submit

La revisión puede tardar unas semanas y la aprobación no está garantizada.

## Si piden cambios

Los criterios piden `destructiveHint: true` en las herramientas que "modifican o borran" datos. La dirección del directorio lo declara en doce más (`CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS`): las que sobrescriben, cancelan o cierran algo, y las que envían o gastan algo que no se recupera. El análisis automático de OpenAI marcó diez, y no las mismas en cada pasada. El MCP completo conserva las que ya tenía: subirlo allí hace que los clientes ya conectados pidan más confirmaciones, y el control de contratos lo trata como una ruptura.

Después de desplegar un cambio de herramientas hay que volver a leerlas en los dos portales.

## Después de la aprobación

1. Pulsar **Publish** en la ficha. Aprobada no significa publicada.
2. Enlazar `https://claude.ai/directory/connectors/ringee` desde la web y la documentación, que hoy explican cómo añadir un conector personalizado.
3. Pedir la verificación de la organización en **Help and appeals → Request verified**. Exige demostrar el dominio. La etiqueta **Verified** del conector la decide Anthropic y no se solicita.
4. Tener lista una cuenta con datos de ejemplo y el teléfono ya verificado, por si un revisor la pide por correo.
5. Enviar el plugin de `packages/agent` como **Plugin bundle**. Antes, su `.mcp.json` debe dejar la URL con clave y usar `https://api.ringee.io/api/mcp` con OAuth.
6. Al añadir, renombrar o quitar una herramienta, actualizar también la ficha.
