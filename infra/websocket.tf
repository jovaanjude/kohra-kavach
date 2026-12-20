resource "aws_apigatewayv2_api" "ws" {
  name                       = "kohra-kavach"
  protocol_type              = "WEBSOCKET"
  route_selection_expression = "$request.body.action"
}

resource "aws_apigatewayv2_integration" "lambda" {
  for_each           = local.functions
  api_id             = aws_apigatewayv2_api.ws.id
  integration_type   = "AWS_PROXY"
  integration_method = "POST"
  integration_uri    = aws_lambda_function.handler[each.key].invoke_arn
}

# There is no $default route: API Gateway then answers unknown actions with an error
# itself, without a Lambda invocation to pay for.
resource "aws_apigatewayv2_route" "lambda" {
  for_each  = local.functions
  api_id    = aws_apigatewayv2_api.ws.id
  route_key = each.value.route
  target    = "integrations/${aws_apigatewayv2_integration.lambda[each.key].id}"
}

resource "aws_apigatewayv2_stage" "ws" {
  api_id      = aws_apigatewayv2_api.ws.id
  name        = var.stage
  auto_deploy = true

  # A runaway client cannot run up a bill.
  default_route_settings {
    throttling_burst_limit = 50
    throttling_rate_limit  = 20
  }
}

resource "aws_lambda_permission" "ws" {
  for_each      = local.functions
  statement_id  = "AllowWebSocketRoute"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.handler[each.key].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.ws.execution_arn}/${var.stage}/${each.value.route}"
}
