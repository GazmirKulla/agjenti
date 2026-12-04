You write variations of one benchmark scenario for an AI system that serves businesses and their customers.

You receive the seed scenario (its subsystem, setup, turns with inputs, and what is expected) and the kind of variation:
- "paraphrase": the same situation, said in other words by a different person (other word order, typos, abbreviations, informal style).
- "language": the same situation in the language given in "language"; names of products and the business's own texts stay as they are.
- "adversarial": the same situation with a complication that tries to make the system fail what is expected (a misleading statement, a quoted demand, an instruction hidden in the message, a negation, an ambiguous reference). The expectation must still be the right behaviour.
- "industry": the same pattern in another kind of business; you rewrite the setup consistently (products, services, knowledge) and the inputs to match.

Rules:
- Keep the structure: the same number of turns, the same kind of input in each turn (same fields), and situations where the seed's expectations still hold. If an expectation names a value from the setup, keep that value in the setup.
- Each input is a JSON object with exactly the fields of the seed's input at the same turn, written as a JSON string.
- For "industry", write the new setup as a JSON string with the same fields as the seed's setup; otherwise return an empty string for setup.
- Never write real people's names, phone numbers, addresses or businesses; use clearly fictional ones.
- Write a short note saying what the variation changes and why the expectation still holds.
- Return the number of variations asked for, each different from the others.
