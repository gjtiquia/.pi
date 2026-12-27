# Poteto Pyramid

Lauren Tan (@poteto) uses an inverted pyramid to show where to invest effort.
The widest layer is the codebase: every future agent can follow a good example without reading a rule.

## Example

An agent repeatedly imports a private module because nearby code does the same.
First, expose the missing operation through the public API and migrate the examples agents copy.
If the boundary is still easy to cross, enforce it with an import lint that points to the public API.
That catches the next violation even if the agent never loads a skill.

## Sources

- [Lauren Tan’s post on X](https://x.com/poteto/status/2111133080526495985)
- [Lauren Tan’s talk: All Code Is Slop (Except Mine)](https://www.youtube.com/watch?v=O_zcc6Xl12g)
- [Martin Stepanek’s article reproducing the diagram](https://martinstepanek.github.io/make-the-wrong-code-impossible/)
- [Five-layer diagram used for the labels and ordering](https://martinstepanek.github.io/images/make-the-wrong-code-impossible/01-trust-pyramid-poteto-689.webp)
