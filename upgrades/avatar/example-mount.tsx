// Smallest possible mount for the Avatar upgrade. Copy this into the
// detached avatar page when the foundation is ready (see README.md —
// parked until after the chip-toggle fix). In Next.js, the file that
// renders this needs "use client" at the top.

import { AvatarOrb, createFetchResponder } from "./index";

export default function AvatarPage() {
  return (
    <div className="h-dvh w-full">
      <AvatarOrb
        respond={createFetchResponder("/api/avatar/respond")}
        // onPoke={(zone) => persistPoke(zone)}
        // onSelfState={(selfState) => persistSelfState(selfState)}
        // initialSkin={stored.skin} // "orb" | "retro" | "3d"
        // initialPokeCount={stored.pokeCount}
        // initialTalkCount={stored.talkCount}
      />
    </div>
  );
}
