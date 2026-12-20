output "budget_name" {
  description = "Name of the monthly cost budget."
  value       = aws_budgets_budget.monthly.name
}

output "websocket_url" {
  description = "wss:// address the web app connects to."
  value       = aws_apigatewayv2_stage.ws.invoke_url
}

output "site_url" {
  description = "Public address of the site."
  value       = "https://${aws_cloudfront_distribution.web.domain_name}"
}

output "bucket_name" {
  description = "Bucket the web build is uploaded to."
  value       = aws_s3_bucket.web.bucket
}

output "distribution_id" {
  description = "CloudFront distribution to invalidate after an upload."
  value       = aws_cloudfront_distribution.web.id
}

output "ghost_secret" {
  description = "Signs Fog Theater's ghost tokens at build time. Never shipped to the browser."
  value       = random_password.ghost_secret.result
  sensitive   = true
}
