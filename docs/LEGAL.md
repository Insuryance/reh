# Legal and responsible use

Reverse engineering hardware is legal and routine engineering practice. The constraints are on what you do with the findings, not on the activity. This document is general information, **not legal advice** — consult your own counsel before you ship, sell, or publish results.

## Legitimate uses this tool is built for

- Teardown and benchmarking of competitor or reference devices
- Repair, maintenance, and spare-part sourcing
- Interoperability with another vendor's accessory, dock, or protocol
- Firmware and hardware security research on your own and third-party devices
- Legacy support when the original vendor is gone

## Where the lines sit

- **Technical protection measures.** Do not circumvent access controls to reach protected content (DMCA §1201 and equivalents). Security-research and repair exemptions exist and matter — know which apply to you.
- **Cloning.** Do not copy a protected design to pass it off as the original. Patents, trade dress, and mask-work rights on chip layouts can all apply even when no copyright does.
- **Contracts and NDAs.** Reverse engineering something you received under NDA or a restrictive EULA is a contract question. The tool cannot know your agreements; you do.
- **Clean room.** For interoperability, have one person document behavior and a second implement from that spec. The evidence store exists to make that separation auditable.

## How the tool is designed to keep you on the right side

- **Read-only.** No write, erase, or flash-programming tool ships. The tool reads devices; it does not modify them.
- **Human approval.** Every action that touches a live board requires a person's approval at the time, per call.
- **Evidence trail.** Every claim cites hashed evidence, so a result can be audited and a clean-room boundary can be demonstrated.

You are responsible for having the right to analyze a given device and for how you use what you learn.
