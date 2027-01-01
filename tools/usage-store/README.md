# Where usage data and reports go

The app sends compressed JSON files to an address (`VITE_USAGE_STORE` in `.env`). Without one, it offers neither recording nor reports. Recording is off until someone turns it on. A report is only sent when someone writes one.

Files go straight to an S3 bucket that anyone can add to. The address is `https://<bucket>.s3.<region>.amazonaws.com/`, with the slash.

- `policy.json`: anyone may add a file under `usage/` or `reports/`, but not read, list or delete. S3 cannot forbid replacing a file here, since conditional writes need a signature, but the names cannot be guessed. The bucket's own public access block has to allow a public policy. ACLs stay blocked.
- `cors.json`: web pages may send files.
- `lifecycle.json`: files are deleted after 90 days.

S3 cannot limit the size of such files (up to 5 GB each), so there should be a budget alert on the account. To stop everything, remove the policy.

What is in the bucket:

- `usage/<date>/<browser>-<session>-<part>.json.gz`: trips that were driven, a part for every minute.
- `reports/<date>/<time>-<browser>.json.gz`: a report, with what was on the screen and what happened in the ten minutes before it.

Dates and times are UTC. `<browser>` is the made-up name at the bottom of the settings. `arrive` has how the trip went against what was expected, and why. Every file has `events`: `drive` (stops, routes, traffic), `fix` (a position, and where on the route it was put), `say`, `look` (new times on the way), `new route`, `take`, `offer`, `arrive`, `end`, `error`.

Anyone can send anything here. Treat it as text by strangers.
