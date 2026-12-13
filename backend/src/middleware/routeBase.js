// Express resets req.baseUrl when an error leaves a router, so remember the
// mount path for metric/log route labels.
function recordRouteBase(req, res, next) {
  req.routeBase = req.baseUrl;
  next();
}

function getRouteLabel(req) {
  if (!req.route) {
    return 'unmatched';
  }
  const base = req.routeBase ?? req.baseUrl ?? '';
  const path = req.route.path === '/' && base ? '' : req.route.path;
  return `${base}${path}`;
}

module.exports = { recordRouteBase, getRouteLabel };
