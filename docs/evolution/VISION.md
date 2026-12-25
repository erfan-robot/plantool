# Vision: a personal, model-independent software factory

We want to submit requirements from anywhere and have a local or VPS-hosted worker turn approved requirements into verified changes across our AI projects. The owner controls priorities, budget and strategic decisions. The system should idle without model calls when no eligible work exists.

Plantool owns intent, project knowledge, dependencies, decisions, contracts and task readiness. Lira (Language Independent Representation API) aims to separate program semantics from target-language syntax. A runner owns execution and model routing. Git owns durable history; CI supplies independent evidence; GitHub Pages presents the published state.

The central hypothesis is that better planning and constrained semantic representations reduce the intelligence and context required from a model. Test this hypothesis, do not assume it. Small models should be the default for bounded work; stronger models are escalation paths. Deterministic software should handle everything it can reliably handle.

Plantool is the first dogfooding project. Improvements that demonstrably help its agents should benefit other projects through versioned releases. Never optimize solely for ticket throughput, token count or benchmark scores at the expense of correctness.

Non-goals: mandatory cloud service, mandatory Lira for all code, universal source translation, uncontrolled self-modification, automatic production deployment, replacing GitHub collaboration, or training a new foundation model. Deno is a proposed runtime for Plantool, not a requirement for projects managed by it.
