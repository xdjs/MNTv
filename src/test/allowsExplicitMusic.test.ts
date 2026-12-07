import { it, expect } from "vitest";
import { allowsExplicitMusic } from "@/lib/engines/allowsExplicitMusic";

const account = (music?: unknown) => ({ data: { data: [{ attributes: { restrictions: music === undefined ? {} : { music } } }] } });

it("allows explicit music only when the account's music rating is explicit", () => {
  expect(allowsExplicitMusic(account("explicit"))).toBe(true);
});

it.each([["clean"], [undefined], [""], [null]])("keeps restrictions for %j", (music) => {
  expect(allowsExplicitMusic(account(music))).toBe(false);
});

it("keeps restrictions when the response is missing or malformed", () => {
  expect(allowsExplicitMusic(undefined)).toBe(false);
  expect(allowsExplicitMusic({ data: [] })).toBe(false);
});
