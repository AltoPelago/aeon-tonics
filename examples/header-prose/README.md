# Header and prose workflow inputs

Use these staged sources with the explicit `header-prose` target. The expanded header declares `mode:symbol = |strict|`. The payloads are byte-identical to their [apply](../apply-workflow/) and [diff/edit](../diff-edit-workflow/) originals.

- In [apply](apply-workflow/), `$.app.status` moves from `"draft"` to `"ready"`. The stale document still says `"other"`.
- In [diff/edit](diff-edit-workflow/), `$.app.count` moves from `1` to `2`.

The migration rehearsal checks the source files and canonical bytes. The existing workflow scripts and generated patches still use the original inputs. Regenerate patches with the matching reader before switching those scripts.
