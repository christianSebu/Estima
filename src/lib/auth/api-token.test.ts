import { test } from "node:test";
import assert from "node:assert/strict";
import { isAuthorized } from "./api-token";

function makeRequest(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) {
    headers.set("authorization", authorization);
  }
  return new Request("http://localhost/api/valuations", { method: "POST", headers });
}

test("accepte un jeton Bearer exact", () => {
  const prev = process.env.API_TOKEN;
  process.env.API_TOKEN = "secret-de-test-1234";
  try {
    assert.equal(isAuthorized(makeRequest("Bearer secret-de-test-1234")), true);
  } finally {
    process.env.API_TOKEN = prev;
  }
});

test("refuse un jeton erroné de même longueur ou de longueur différente", () => {
  const prev = process.env.API_TOKEN;
  process.env.API_TOKEN = "secret-de-test-1234";
  try {
    assert.equal(isAuthorized(makeRequest("Bearer secret-de-test-9999")), false);
    assert.equal(isAuthorized(makeRequest("Bearer court")), false);
    assert.equal(isAuthorized(makeRequest("Bearer secret-de-test-1234-trop-long")), false);
  } finally {
    process.env.API_TOKEN = prev;
  }
});

test("refuse en l'absence d'en-tête, de préfixe Bearer ou de variable API_TOKEN", () => {
  const prev = process.env.API_TOKEN;
  process.env.API_TOKEN = "secret-de-test-1234";
  try {
    assert.equal(isAuthorized(makeRequest()), false);
    assert.equal(isAuthorized(makeRequest("Basic secret-de-test-1234")), false);
    process.env.API_TOKEN = "";
    assert.equal(isAuthorized(makeRequest("Bearer ")), false);
    delete process.env.API_TOKEN;
    assert.equal(isAuthorized(makeRequest("Bearer secret-de-test-1234")), false);
  } finally {
    if (prev === undefined) delete process.env.API_TOKEN;
    else process.env.API_TOKEN = prev;
  }
});
