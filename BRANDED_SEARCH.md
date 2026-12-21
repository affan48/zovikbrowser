# ZOVIK Search

This document describes the previous optional third-party adapter. The desktop entry point now uses independent ZOVIK Search and leaves this adapter inactive. Open it from a normal new tab. If no API provider is configured, the built-in homepage offers direct Google search and ordinary omnibox searches still use the saved provider, with Google as the default. Google also remains available in Settings after branded search is configured.

## Configure Brave Search

Use a valid subscription key for an API plan that authorizes your intended use. Set these environment variables in the desktop launch environment and restart ZOVIK Browser. Supply the token through a local secret-injection mechanism or an existing environment variable. Keep it out of source, shell history and installer files.

| Variable | Value |
| --- | --- |
| ZOVIK_SEARCH_PROVIDER | brave |
| ZOVIK_BRAVE_SEARCH_TOKEN | The operator's Brave Search API subscription token |
| ZOVIK_SEARCH_SUGGEST | Optional. Set to 1 for Brave autosuggest if your plan supports it. This sends typed search prefixes to Brave. |

A configured provider becomes the search default for new profiles. Saved direct providers remain selected until you change them in Settings. To use branded search as your default, choose **ZOVIK Search**. **ZOVIK Search (local development)** is the separately operated independent prototype.

The internal page displays Brave web results, provider-served icons when available, spelling corrections and page navigation when Brave reports more results. It attributes results to Brave with the official logo. Search and suggestions have separate request limits, and transient results live in the current shell. API failures display a retry and an explicit Google action.

The API token is read in Electron main and removed from the process environment before the browser window is created. The adapter calls fixed Brave HTTPS endpoints and refuses redirects. Only icons from Brave's image host are read, without the token. Both responses and icons have time and size limits. The renderer receives result strings and bounded image data through validated IPC. Result text is rendered as text, and result URLs open through the existing website navigation policy. The adapter is unavailable in private tabs. Tor remains disabled. Production distributions must never bundle a shared vendor key.

Run the local fixture suite with `npm.cmd run test:branded-search` after building. It uses an injected fixture provider with no live network calls. Run `npm.cmd run test:search-browser` with no branded API configured to check the direct Google flow.

[Brave Search Web API](https://api-dashboard.search.brave.com/documentation/services/web-search)  
[Brave Autosuggest](https://api-dashboard.search.brave.com/documentation/services/suggest)  
[Brave API terms](https://api-dashboard.search.brave.com/terms-of-service)  
[Brave branding assets](https://brave.com/brave-branding-assets/)
