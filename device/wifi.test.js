import { wifiSettings } from "./wifi.js";

test("parses config correctly", () => {
  expect(
    wifiSettings.parseConfigContent(`ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=NO
    
network={
  ssid="one"
  psk="two"
}`)
  ).toEqual([
    {
      ssid: "one",
      psk: "two",
    },
  ]);

  expect(
    wifiSettings.parseConfigContent(`ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=NO

network={
  ssid="one"
  psk="two"
}
  
network={
  ssid="three"
  psk="four"
}
  
`)
  ).toEqual([
    {
      ssid: "one",
      psk: "two",
    },
    {
      ssid: "three",
      psk: "four",
    },
  ]);
});

test("sets config correctly", () => {
  expect(
    wifiSettings.toConfigContent([
      {
        ssid: "one",
        psk: "password-two",
      },
      {
        ssid: "three",
        psk: "password-four",
      },
    ])
  ).toEqual(`ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=NO

network={
  ssid="one"
  psk="password-two"
}

network={
  ssid="three"
  psk="password-four"
}

`);
});

test("parses networks regardless of field order and extra fields", () => {
  expect(
    wifiSettings.parseConfigContent(`network={
  scan_ssid=1
  psk="secret"
  ssid="myssid"
  priority=1
}`)
  ).toEqual([{ ssid: "myssid", psk: "secret" }]);
});

test("parses open networks (no psk) with an empty psk", () => {
  expect(
    wifiSettings.parseConfigContent(`network={
  ssid="openwifi"
  key_mgmt=NONE
}`)
  ).toEqual([{ ssid: "openwifi", psk: "" }]);
});

test("returns an empty array when there are no networks", () => {
  expect(wifiSettings.parseConfigContent("country=NO\n")).toEqual([]);
  expect(wifiSettings.parseConfigContent("")).toEqual([]);
});

test("round-trips parse(toConfigContent(x))", () => {
  const networks = [
    { ssid: "one", psk: "password-two" },
    { ssid: "three", psk: "password-four" },
  ];
  expect(
    wifiSettings.parseConfigContent(wifiSettings.toConfigContent(networks))
  ).toEqual(networks);
});

test("reads a hashed password, and ignores the commented plain one", () => {
  const hash = "59e0d07fa4c7741797a4e394f38a5c321e3bed51d54ad5fcbd3f84bc7415d73d";
  const networks = [{ ssid: "Hytta", psk: hash }];

  expect(
    wifiSettings.parseConfigContent(`network={
  ssid="Hytta"
  #psk="plain-password"
  psk=${hash}
}`)
  ).toEqual(networks);
  expect(wifiSettings.toConfigContent(networks)).toContain(`psk=${hash}\n`);
});

test("keeps a } in a name and password", () => {
  const networks = [{ ssid: "a}b", psk: "abc}defgh" }];

  expect(
    wifiSettings.parseConfigContent(wifiSettings.toConfigContent(networks))
  ).toEqual(networks);
});

test("writes an open network without a psk", () => {
  const content = wifiSettings.toConfigContent([{ ssid: "open", psk: "" }]);

  expect(content).toContain("key_mgmt=NONE");
  expect(content).not.toContain("psk=");
});

test("keeps the other settings of a network that is not changed", () => {
  const existing = `network={
  ssid="hidden"
  scan_ssid=1
  psk="password1"
}
`;
  const unchanged = [{ ssid: "hidden", psk: "password1" }];
  const changed = [{ ssid: "hidden", psk: "password2" }];

  expect(wifiSettings.toConfigContent(unchanged, existing)).toContain(existing);
  expect(wifiSettings.toConfigContent(changed, existing)).not.toContain(
    "scan_ssid"
  );
});

test("repairs an empty psk written by an older version", () => {
  const content = wifiSettings.toConfigContent(
    [{ ssid: "open", psk: "" }],
    'network={\n  ssid="open"\n  psk=""\n}\n'
  );

  expect(content).not.toContain("psk=");
});

test.each([
  ["no networks", []],
  ["missing data", [undefined]],
  ["an empty name", [{ ssid: "", psk: "password1" }]],
  ["a name over 32 bytes", [{ ssid: "ø".repeat(17), psk: "password1" }]],
  ["a short password", [{ ssid: "a", psk: "short" }]],
  ["a long password", [{ ssid: "a", psk: "x".repeat(64) }]],
  ["a quote", [{ ssid: 'evil"', psk: "password1" }]],
  ["a line break", [{ ssid: "a", psk: "password1\n}" }]],
  ["one bad of two", [{ ssid: "a", psk: "password1" }, { ssid: "b", psk: "x" }]],
])("refuses %s", (_, config) => {
  expect(() => wifiSettings.toConfigContent(config)).toThrow("Invalid wifi");
});
