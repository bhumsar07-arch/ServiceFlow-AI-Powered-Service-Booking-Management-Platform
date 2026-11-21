# ADR 0001: Modular monolith for the main backend

**Status:** Accepted

## Context

The backend covers authentication, providers, availability, bookings, reviews and notifications. These features share data heavily: creating a booking reads a provider, a service and a slot, then writes a booking and an event, all in one database transaction.

## Decision

Build one Express application, organised into feature modules under `backend/src/modules/`. Each module owns its routes, controller, service, repository and validators. Modules call each other through service functions, not by reaching into each other's queries.

## Why not microservices

- A booking must be created atomically. Across separate services that needs distributed transactions or sagas, which add a great deal of complexity for no benefit at this scale.
- Every service boundary adds a network call that can fail or time out.
- One team and one deployable unit mean one thing to run, test and debug.

## Consequences

- Simple local development and deployment.
- The whole backend scales together. If one feature later needs independent scaling, its module boundary makes it straightforward to extract.
- Discipline is needed to keep modules from becoming tangled.
