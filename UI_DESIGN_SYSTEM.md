# ZOVIK UI design system

## Browser shell

Obsidian and Ice are the user-selectable themes. Shared shell tokens define the base, surface, raised controls, text, borders and focus. Segoe UI Variable and the Windows system font stack keep typography local. Lucide supplies the action icons. The angular Z is a CSS silhouette used in the title bar and new-tab page.

The compact title bar groups tab and window actions. The omnibox uses a theme-aware suggestion list with matched-text emphasis, keyboard selection and a six-row viewport that can scroll through up to ten suggestions. Native website views retain their own sandbox and shift below the list while it is open. The new-tab search uses the same list styling and supports Arrow keys, Enter and Escape.

## New tab and private workspace

The normal workspace combines search, shortcuts, appearance settings and access to private browsing. Frequently visited sites are based on successful normal-workspace navigations during the current browser window. The site list holds origins and counts in memory and excludes configured search-provider origins. Private mode never receives that list.

## Search results

The independent Search page follows the system color scheme. Source names and URLs appear above result titles. Match emphasis uses foreground weight and preserves plain-text rendering. The page provides live suggestions, result count, measured duration and pagination. When expansion retrieves a corrected query, a link reruns the original query with expansion disabled.

Result icons currently identify web links generically. Language settings, persistent bookmarks and history, and a per-tab pin or grouping design are still open.
