# Unity C#

## Component data

- Serialize the choices someone makes in the Inspector. Derive values that must agree with those choices.
  - If every entry in a collection represents an available option, use its length as the option count.
    Keep a separate limit only if it represents an independent constraint.
  - Group fields that describe one option into a serializable type so adding an option is one Inspector edit.
    When each entry needs its own collection, use a `[Serializable]` row type rather than a jagged array.

- Choose where runtime state lives by asking who needs it and for how long.
  - If one operation produces a value for the next, return it and pass it as an argument.
  - Use a component field when separate callbacks need the same state across calls, such as input collected in `Update`
    and consumed in `FixedUpdate`.

## Reading a component

- In a component that coordinates several steps, keep the entry point and the steps together in execution order.
  - Put implementation helpers below that flow so the reader can follow it without skipping over helper bodies.
  - Keep a serialized field with the other configuration fields. If its type exists only for this component,
    put the private nested type definition below the methods that use it.

- Name values where their meaning changes.
  - For example, `localTarget = transform.InverseTransformPoint(worldTarget)` makes the coordinate space clear at later uses.
    Use a separate local when it explains a distinction the type alone cannot express.
  - Use a collection lookup when only the data varies. Prefer a traditional `switch` statement when the behavior varies by case.

## Updates and object lifetime

- Make it clear whether work continues in the current tick.
  - If a transition finishes the tick, use `return` in an update callback or `continue` in a frame loop.
    This keeps the new state from falling through into logic intended for the old state.

- Distinguish stopping a component's work from destroying it.
  - Unity defers `Destroy`. If outgoing behavior must stop immediately, disable the component or deactivate its GameObject
    before scheduling destruction. Choose the narrowest scope that stops the work in question.
  - Handle work outside Unity's update callbacks separately: disabling a component does not by itself cancel an async task
    or unsubscribe a C# event handler.
