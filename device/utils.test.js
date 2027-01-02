import { bashCmd, runInBackground } from "./utils.js";

test("resolves with stdout", async () => {
  await expect(bashCmd("echo hi", true)).resolves.toBe("hi");
});

test("strips newlines from multiline output", async () => {
  await expect(bashCmd("printf 'a\\nb\\nc'", true)).resolves.toBe("abc");
});

test("rejects when the command exits non-zero", async () => {
  const err = jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(bashCmd("exit 3", true)).rejects.toBeTruthy();

  err.mockRestore();
});

test("a failed background command does not reject", async () => {
  const err = jest.spyOn(console, "error").mockImplementation(() => {});
  const onRejection = jest.fn();
  process.on("unhandledRejection", onRejection);

  runInBackground("exit 3", true);
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(err).toHaveBeenCalled();
  expect(onRejection).not.toHaveBeenCalled();

  process.off("unhandledRejection", onRejection);
  err.mockRestore();
});

test("stops a command that runs past its time limit", async () => {
  const err = jest.spyOn(console, "error").mockImplementation(() => {});

  await expect(
    bashCmd("exec sleep 5", true, { timeout: 50, killSignal: "SIGKILL" })
  ).rejects.toMatchObject({ killed: true });

  err.mockRestore();
});
