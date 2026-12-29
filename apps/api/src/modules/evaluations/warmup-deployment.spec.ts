import { isPublicDeploymentAddress, deploymentUrl, inspectWarmupDeployment, WarmupEvidenceError, isHostingStartupPage } from "./warmup-deployment";
import { lookup } from "dns/promises";
import { request } from "https";
import { EventEmitter } from "events";
jest.mock("dns/promises", () => ({ lookup: jest.fn() }));
jest.mock("https", () => ({ request: jest.fn() }));
describe("Warmup deployment inspection", () => {
  beforeEach(() => { jest.clearAllMocks(); });
  function response(status: number, body = "<html><main>Tasks</main></html>", type = "text/html") {
    (lookup as jest.Mock).mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    (request as unknown as jest.Mock).mockImplementation((_url, _options, callback) => {
      const req = new EventEmitter() as any;
      req.end = () => { const res = Object.assign(new EventEmitter(), { statusCode: status, headers: { "content-type": type } });
        callback(res); res.emit("data", Buffer.from(body)); res.emit("end"); req.emit("close"); };
      return req;
    });
  }
  it.each([408, 429, 500, 503])("keeps HTTP %s temporary failures retryable", async status => {
    response(status);
    const error = await inspectWarmupDeployment("https://example.com", { maxWaitMs: 0 }).catch(e => e);
    expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(WarmupEvidenceError);
    expect(error.message).toContain(`HTTP ${status}`);
  });
  it.each([[404, "<html>Missing</html>", "text/html"], [200, "{}", "application/json"]])("reports a useful evidence failure for HTTP %s", async (status, body, type) => {
    response(status as number, body as string, type as string);
    await expect(inspectWarmupDeployment("https://example.com")).rejects.toBeInstanceOf(WarmupEvidenceError);
  });
  it("waits through a hosting startup page and retries until the real app is ready", async () => {
    jest.useFakeTimers();
    try {
      const waiting = jest.fn().mockResolvedValue(undefined);
      response(200, '<html><title>Render - Application loading</title></html>');
      const original = (request as jest.Mock).getMockImplementation()!;
      let calls = 0;
      (request as jest.Mock).mockImplementation((...args: any[]) => {
        calls++;
        if (calls === 3) response(200, '<html><main>My real task app</main></html>');
        return (calls < 3 ? original : (request as jest.Mock).getMockImplementation()!)(...args);
      });
      const promise = inspectWarmupDeployment("https://demo.onrender.com", {onWait: waiting});
      const assertion = expect(promise).resolves.toMatchObject({html:expect.stringContaining('My real task app')});
      await jest.runAllTimersAsync();await assertion;
      expect(calls).toBe(3);expect(waiting).toHaveBeenCalledTimes(2);
    } finally {jest.useRealTimers();}
  });
  it("bounds the wait and does not accept a host loading screen as the app", async () => {
    jest.useFakeTimers();
    try {
      response(200,'<html><title>Render - Application loading</title></html>');
      const promise=inspectWarmupDeployment('https://demo.onrender.com',{maxWaitMs:10000});
      const assertion=expect(promise).rejects.toThrow('did not become ready within 10 seconds');
      await jest.runAllTimersAsync();await assertion;
      expect(request).toHaveBeenCalledTimes(2);
    } finally {jest.useRealTimers();}
  });
  it("recognises Render's interstitial without rejecting an app merely mentioning Render", () => {
    expect(isHostingStartupPage('https://demo.onrender.com','<html><title>Application loading</title></html>')).toBe(true);
    expect(isHostingStartupPage('https://demo.example.com','<html>Powered by Render <h1>Your service is starting up</h1></html>')).toBe(true);
    expect(isHostingStartupPage('https://demo.onrender.com','<html><title>Todo</title><p>Hosted on Render</p></html>')).toBe(false);
  });
  it("accepts a public HTML application", async () => {
    response(200);
    await expect(inspectWarmupDeployment("https://example.com")).resolves.toMatchObject({ html: expect.stringContaining("Tasks") });
  });
  it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "172.16.1.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "198.18.1.2", "192.0.2.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "::1", "::ffff:127.0.0.1"])("blocks non-public address %s", address => expect(isPublicDeploymentAddress(address)).toBe(false));
  it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34"])("accepts globally routed address %s", address => expect(isPublicDeploymentAddress(address)).toBe(true));
  it.each(["http://example.com", "https://user:password@example.com", "https://example.com:8443", "file:///tmp/test"])("rejects unsafe URL %s", url => expect(() => deploymentUrl(url)).toThrow());
  it("rejects mixed public/private DNS answers before making any request", async () => {
    (lookup as jest.Mock).mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]);
    await expect(inspectWarmupDeployment("https://example.com")).rejects.toThrow("public internet");
  });
});
