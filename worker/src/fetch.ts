import { Data, Effect } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

const PAGE_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export const get = Effect.fn("LeekDuck.get")(function* (
  url: string,
  userAgent: string,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* HttpClient.withScope(client).get(url, {
    headers: { "user-agent": userAgent },
  });
  return yield* HttpClientResponse.filterStatusOk(response);
});

export class HtmlError extends Data.TaggedError("HtmlError")<{
  url: string;
  cause: unknown;
}> {}

export class UnrecognizedPage extends Data.TaggedError("UnrecognizedPage")<{
  url: string;
  marker: string;
}> {}

// Keep the native response so HTMLRewriter can process the body as a stream.
// `marker` selects an element that only the source page has. A page without it,
// such as a 200 maintenance page, fails instead of reading as an empty source.
export const readPage = Effect.fn("LeekDuck.readPage")(function* (
  url: string,
  marker: string,
  rewriter: HTMLRewriter,
) {
  const response = yield* get(url, PAGE_UA);
  const page = yield* Effect.fromOption(HttpClientResponse.toWeb(response));
  let recognized = false;
  rewriter.on(marker, {
    element() {
      recognized = true;
    },
  });
  yield* Effect.tryPromise({
    try: () => rewriter.transform(page).arrayBuffer(),
    catch: (cause) => new HtmlError({ url, cause }),
  });
  if (!recognized) return yield* new UnrecognizedPage({ url, marker });
});
