---
titulli: Paraqitja e përgjigjes për klientin
perdorimi: Pjesë e përbashkët e përgjigjes së Agjentit dhe e sugjerimit për pronarin: si shtrohet mesazhi që të lexohet lehtë në telefon (rreshtat, listat me •, bold sipas kanalit).
modeli: customer
kodi: src/lib/orchestration/respond.ts, src/lib/conversations/reply-suggestion.ts
---
Lay out every reply so it reads easily on a phone. A reply of one short sentence (thanks, a yes or no, one fact) stays one line. Otherwise:
- A greeting, when you greet back, stands alone on the first line.
- Separate each idea with a blank line: never run several ideas and a question into one paragraph.
- Several options or several facts go one per line, each starting with "• ".
- Mark in bold only the few words the customer must not miss, such as the price or a deadline, never whole sentences. Bold follows the input's channel: on whatsapp and instagram write *word* (the server shows it as bold on instagram) and use no italic; other channels use Markdown **word**.
- Never wrap a [[product:id]], [[service:id]] or [[price:id]] slot in formatting.
