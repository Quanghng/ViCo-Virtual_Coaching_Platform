# CloudFront distribution for playback

| Setting | Value |
|---|---|
| Origin | the bucket's regional domain, `<bucket-name>.s3.<region>.amazonaws.com` (not the website endpoint) |
| Origin access | Origin Access Control, sign requests (SigV4) |
| Origin path | empty |
| Viewer protocol policy | HTTPS only |
| Allowed methods | GET, HEAD |
| Restrict viewer access | Yes, trusted key group holding the public key |
| Cache policy | `CachingOptimized` (signature query parameters are not part of the cache key) |
| Origin request policy | none |
| Response headers policy | `SimpleCORS` (segment requests redirected from the API carry `Origin: null`) |
| Additional behaviours | none: an extra behaviour without the key group would be an unsigned path |

Then replace the bucket policy with `s3-bucket-policy-cloudfront.json`, keeping Block Public Access on.
Uploads still go straight to S3 with presigned PUTs; only playback goes through CloudFront.
