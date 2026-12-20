# `terraform test`: plans everything against a fake AWS provider. No account is
# contacted and nothing is created. Needs the Lambda bundles (pnpm --filter backend build).

mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
}

variables {
  alert_email = "student@example.com"
}

run "cost_rules" {
  command = plan

  assert {
    condition     = aws_budgets_budget.monthly.limit_amount == "5"
    error_message = "The monthly budget must stay at 5 USD."
  }

  assert {
    condition = alltrue([
      for t in [aws_dynamodb_table.connections, aws_dynamodb_table.reports, aws_dynamodb_table.hazards] :
      t.billing_mode == "PAY_PER_REQUEST" && t.ttl[0].enabled
    ])
    error_message = "Every table must be on-demand with TTL."
  }

  assert {
    condition = length(aws_lambda_function.handler) == 5 && alltrue([
      for f in aws_lambda_function.handler :
      f.memory_size <= 1024 && f.timeout == 6 && f.architectures == tolist(["arm64"]) && length(f.vpc_config) == 0
    ])
    error_message = "Lambdas must be the five small arm64 functions, outside any VPC."
  }

  assert {
    condition     = alltrue([for g in aws_cloudwatch_log_group.lambda : g.retention_in_days == 3])
    error_message = "Logs must be kept for 3 days only."
  }

  assert {
    condition     = aws_apigatewayv2_stage.ws.default_route_settings[0].throttling_rate_limit <= 20
    error_message = "The WebSocket stage must stay throttled."
  }
}

run "least_privilege" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for f in local.functions : [for a in f.allow : [for action in a.actions : !strcontains(action, "*")]]
    ]))
    error_message = "No wildcard IAM actions."
  }
}

run "rejects_a_bad_email" {
  command = plan

  variables {
    alert_email = "not-an-email"
  }

  expect_failures = [var.alert_email]
}
