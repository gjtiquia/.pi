import { expect, spyOn, test } from "bun:test";
import { logger } from "./index";

test("log and warn keep the original console method and arguments", () => {
    using info = spyOn(console, "log").mockImplementation(() => {});
    using warn = spyOn(console, "warn").mockImplementation(() => {});

    logger.log("Listening on port", 3000);
    logger.warn("Storage almost full");

    expect(info).toHaveBeenCalledWith("level=INFO", "Listening on port", 3000);
    expect(warn).toHaveBeenCalledWith("level=WARN", "Storage almost full");
});

test("the console receives the original error with its stack and cause", () => {
    using log = spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("write failed", { cause: new Error("disk full") });

    logger.error("Upload failed", error);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("level=ERROR", "Upload failed\n", error);
    expect(log.mock.calls[0][2]).toBe(error);
});
