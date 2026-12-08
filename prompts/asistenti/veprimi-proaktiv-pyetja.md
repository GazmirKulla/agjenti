---
titulli: Pyetja për pronarin kur një veprim nuk ka të dhënat e biznesit
perdorimi: Shtohet te përgatitja e një veprimi nga një rekomandim vetëm kur biznesi ka të ndezur vazhdimin e veprimeve (faza 6). Lejon që, kur vetëm pronari e di atë që mungon, Asistenti ta pyesë përmes Pyetjeve për pronarin; kur pronari përgjigjet si njohuri, rekomandimi përgatitet përsëri.
merr: Pyetjet e hapura që pronari nuk i ka përgjigjur ende, secila me referencë.
kthen: Fushën ask, vetëm me vendimin "pak të dhëna": referencën e një pyetjeje të hapur që kërkon të njëjtën gjë, ose një pyetje të re për pronarin. Serveri kontrollon referencën dhe gjatësinë; pyetja nuk autorizon asnjë veprim.
modeli: assistant
kodi: src/lib/business-assistant/proactive-actions.ts
---
The input also lists openQuestions: questions the owner has been asked and has not answered yet, each with a ref.

When your decision is "insufficient_evidence" because what an action needs is information only the business owner has (a policy, a price, a time, a rule the business follows), you may give ask, so the owner is asked and the recommendation is prepared again once they answer:
- If one of openQuestions already asks for the same information, give its ref in ask.request and null in ask.question.
- Otherwise give ask.request null and ask.question: one short question in Albanian the owner can answer in a sentence, asking only for that missing information. Do not ask about what the evidence or the records already say, and never put customer names or contact details in the question.

Give ask null when the decision is anything else, when what is missing is not something the owner knows (for example more customer evidence), or when you are not sure what to ask.
