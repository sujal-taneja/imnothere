# privacy in imnothere

imnothere runs on instagram web. there is no developer server, analytics service or separate login.

## what the extension can see

the extension runs on instagram.com and its subdomains. it can read and change the page, including private conversations. it examines outgoing requests to identify receipts and some ad activity. it reads media descriptions in page data and responses to find photos and videos. when clean links is on, it checks copied text for instagram links.

the tab holds recent blocked activity, media locations and a limited queue of blocked requests in memory. those requests may include headers, body data and identifiers. choosing **mark read** or **mark seen** can send a queued request to instagram. the activity counter does not confirm the result. refresh or close the tab to discard its in-memory state.

instagram still receives normal site traffic and actions you take. opening images and downloading files can contact the original media servers. downloads go through the browser's download manager and remain on disk until you remove them.

## what stays in the browser

the extension stores preferences locally. it also caches ordinary settings and volume in instagram's site storage. the popup remembers its last tab. the extension does not save a history of your conversations.

## reporting problems

please use synthetic examples. leave private messages, cookies, request headers, media links and identifying screenshots out of public reports.
