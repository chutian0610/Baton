# Coding standards

## Stateful test doubles

- Model stateful test doubles as a lifecycle: mutate observable state when the operation under test performs the transition that causes it.
- Every completion condition must be reachable from transitions driven inside the operation; require caller-side mutation after the operation returns only for an explicitly negative test.
