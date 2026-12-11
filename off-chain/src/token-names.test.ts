import { describe, expect, it } from "vitest";
import { SETTINGS_TOKEN_NAME } from "@contracts-library/meshjs";

import {
  DEPLOYED_SPENDER_COUNT,
  VAULT_MIN_UTXO_LOVELACE,
  VAULT_TOKEN_NAME,
} from "./vault.js";

const hexToAscii = (hex: string) =>
  Buffer.from(hex, "hex").toString("utf8");

describe("token names (hex, human-readable)", () => {
  it("the vault token is 'family-vault'", () => {
    expect(hexToAscii(VAULT_TOKEN_NAME)).toBe("family-vault");
  });

  it("the settings token is 'settings'", () => {
    expect(hexToAscii(SETTINGS_TOKEN_NAME)).toBe("settings");
  });

  it("the vault needs a 2 ADA minimum UTxO", () => {
    expect(VAULT_MIN_UTXO_LOVELACE).toBe(2_000_000);
  });

  it("the deployed vault runs 3 of the 5 spender scripts", () => {
    expect(DEPLOYED_SPENDER_COUNT).toBe(3);
  });
});
