# Five functions, one role each, with only the actions that function uses.
# Build first: pnpm --filter backend build

locals {
  connections = aws_dynamodb_table.connections.arn
  by_segment  = "${aws_dynamodb_table.connections.arn}/index/bySegment"
  reports     = aws_dynamodb_table.reports.arn
  hazards     = aws_dynamodb_table.hazards.arn
  post_to_ws  = "${aws_apigatewayv2_api.ws.execution_arn}/${var.stage}/POST/@connections/*"

  functions = {
    connect = {
      route = "$connect"
      env   = { GHOST_SECRET = random_password.ghost_secret.result }
      allow = [
        { actions = ["dynamodb:PutItem"], resource = local.connections },
      ]
    }
    disconnect = {
      route = "$disconnect"
      env   = {}
      allow = [
        { actions = ["dynamodb:DeleteItem"], resource = local.connections },
      ]
    }
    # Beyond INFRA.md: UpdateItem on hazards counts passing cars and false clears, and
    # the index query and ManageConnections deliver hazard_clear.
    position = {
      route = "position"
      env   = {}
      allow = [
        { actions = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], resource = local.connections },
        { actions = ["dynamodb:Query"], resource = local.by_segment },
        { actions = ["dynamodb:Query", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], resource = local.hazards },
        { actions = ["execute-api:ManageConnections"], resource = local.post_to_ws },
      ]
    }
    # Beyond INFRA.md: GetItem and UpdateItem on connections hold the proof of movement
    # and the report limit (SPEC.md §14).
    brake = {
      route  = "brake"
      memory = 1024 # CPU grows with memory, and this one's speed is the warning's speed
      env    = {}
      allow = [
        { actions = ["dynamodb:GetItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem"], resource = local.connections },
        { actions = ["dynamodb:Query"], resource = local.by_segment },
        { actions = ["dynamodb:PutItem", "dynamodb:Query"], resource = local.reports },
        { actions = ["dynamodb:Query", "dynamodb:UpdateItem"], resource = local.hazards },
        { actions = ["execute-api:ManageConnections"], resource = local.post_to_ws },
      ]
    }
    # Beyond INFRA.md: the index query counts connected cars.
    observe = {
      route = "observe"
      env   = {}
      allow = [
        { actions = ["dynamodb:UpdateItem"], resource = local.connections },
        { actions = ["dynamodb:Query"], resource = local.by_segment },
        { actions = ["dynamodb:Query"], resource = local.hazards },
        { actions = ["execute-api:ManageConnections"], resource = local.post_to_ws },
      ]
    }
  }
}

data "archive_file" "lambda" {
  for_each    = local.functions
  type        = "zip"
  source_file = "${path.module}/../backend/dist/${each.key}/index.mjs"
  output_path = "${path.module}/../backend/dist/${each.key}.zip"
}

resource "aws_cloudwatch_log_group" "lambda" {
  for_each          = local.functions
  name              = "/aws/lambda/kk-${each.key}"
  retention_in_days = 3
}

data "aws_iam_policy_document" "assume_lambda" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  for_each           = local.functions
  name               = "kk-${each.key}"
  assume_role_policy = data.aws_iam_policy_document.assume_lambda.json
}

data "aws_iam_policy_document" "lambda" {
  for_each = local.functions

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.lambda[each.key].arn}:*"]
  }

  dynamic "statement" {
    for_each = each.value.allow

    content {
      actions   = statement.value.actions
      resources = [statement.value.resource]
    }
  }
}

resource "aws_iam_role_policy" "lambda" {
  for_each = local.functions
  name     = "least-privilege"
  role     = aws_iam_role.lambda[each.key].id
  policy   = data.aws_iam_policy_document.lambda[each.key].json
}

resource "aws_lambda_function" "handler" {
  for_each         = local.functions
  function_name    = "kk-${each.key}"
  role             = aws_iam_role.lambda[each.key].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.lambda[each.key].output_path
  source_code_hash = data.archive_file.lambda[each.key].output_base64sha256
  memory_size      = lookup(each.value, "memory", 256)
  timeout          = 6

  environment {
    variables = merge({
      TABLE_CONNECTIONS = aws_dynamodb_table.connections.name
      TABLE_REPORTS     = aws_dynamodb_table.reports.name
      TABLE_HAZARDS     = aws_dynamodb_table.hazards.name
      WS_ENDPOINT       = "https://${aws_apigatewayv2_api.ws.id}.execute-api.${var.region}.amazonaws.com/${var.stage}"
    }, each.value.env)
  }

  depends_on = [aws_cloudwatch_log_group.lambda, aws_iam_role_policy.lambda]
}
