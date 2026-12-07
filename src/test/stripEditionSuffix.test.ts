import { it, expect } from "vitest";
import { stripEditionSuffix } from "../../supabase/functions/_shared/stripEditionSuffix";

it.each([
  ["Hail to the Thief (Live Recordings 2003-2009)", "Hail to the Thief"],
  ["Paranoid Android - Remastered 2009", "Paranoid Android"],
  ["Creep [Acoustic]", "Creep"],
  ["Weird Fishes/Arpeggi", "Weird Fishes/Arpeggi"],
  ["Everything In Its Right Place", "Everything In Its Right Place"],
  ["Love - Lies", "Love - Lies"],
])("%s → %s", (input, expected) => expect(stripEditionSuffix(input)).toBe(expected));
