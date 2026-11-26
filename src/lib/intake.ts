import { getState } from "./store";
import { llmJSON } from "./llm";
import type { ProductIntake } from "./types";

// Conversational intake: the assistant asks for whatever is missing and
// writes the answers back into the structured form.

type Field = "description" | "features" | "constraints" | "customers" | "pricing" | "regionsExcluded";
const QUESTIONS: Record<Field, string> = {
  description: "In one or two sentences, what does your product do and who is it for?",
  features: "What are the core features or capabilities buyers care most about?",
  constraints: "Any technical constraints or 'not a fit' situations (e.g. required stack, minimum volume)?",
  customers: "Tell me about 2–3 existing customers or reference wins, with results if you have them.",
  pricing: "How do you price it? Platform fee, usage, typical contract value?",
  regionsExcluded: "Any regions or segments you can't sell to yet?",
};
const ORDER: Field[] = ["description", "features", "constraints", "customers", "pricing", "regionsExcluded"];

export async function intakeChat(message: string) {
  const s = getState();
  const intake = s.intake;
  intake.chat.push({ role: "user", content: message });
  const lastAsked = [...intake.chat].reverse().find((m) => m.role === "assistant")?.content;
  const r = await llmJSON<{ updates: Partial<ProductIntake>; reply: string }>({
    agent: "Planner",
    task: "Intake interview turn",
    system:
      "You run a product intake interview for a GTM engine. Extract any facts from the user's latest message into the intake fields (name, description, features, constraints, customers, pricing, regionsExcluded), merging with existing values. Then ask ONE short follow-up question about the most important missing or vague field. Return {\"updates\": {...}, \"reply\": str}.",
    prompt: `Current intake: ${JSON.stringify({ ...intake, chat: undefined })}\nLast question asked: ${lastAsked ?? "none"}\nUser: ${message}`,
    mock: () => {
      const askedField = ORDER.find((f) => QUESTIONS[f] === lastAsked);
      const updates: Partial<ProductIntake> = {};
      if (askedField) updates[askedField] = message;
      else if (!lastAsked) {
        // First message: treat as product description, try to pull a name
        updates.description = message;
        const nm = message.match(/^([A-Z][\w.-]+)\s+(is|helps|does)/);
        if (nm) updates.name = nm[1];
      }
      const nextField = ORDER[(askedField ? ORDER.indexOf(askedField) : 0) + 1];
      return {
        updates,
        reply: nextField ? `Got it. ${QUESTIONS[nextField]}` : "That's everything I need. Hit **Generate ICP** when you're ready.",
      };
    },
  });
  Object.assign(intake, r.data.updates ?? {});
  intake.chat.push({ role: "assistant", content: r.data.reply });
}
