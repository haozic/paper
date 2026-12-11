/** Stable URL key; the generator rejects collisions before publishing. */
function articleId(url) {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i++) hash = Math.imul(hash ^ url.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}
module.exports = { articleId };
