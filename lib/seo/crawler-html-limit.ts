/**
 * Next replaces its default htmlLimitedBots pattern when one is configured.
 * This is that default, plus the main Googlebot token the default omits.
 * Googlebot otherwise streams metadata and can commit HTTP 200 before
 * generateMetadata chooses a status.
 */
export const HTML_LIMITED_BOTS =
  /[\w-]+-Google|Google-[\w-]+|Chrome-Lighthouse|Slurp|DuckDuckBot|baiduspider|yandex|sogou|bitlybot|tumblr|vkShare|quora link preview|redditbot|ia_archiver|Bingbot|BingPreview|applebot|facebookexternalhit|facebookcatalog|Twitterbot|LinkedInBot|Slackbot|Discordbot|WhatsApp|SkypeUriPreview|Yeti|googleweblight|Googlebot/;
