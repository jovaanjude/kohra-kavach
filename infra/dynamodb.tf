# SPEC.md §8. On-demand billing and TTL on every table; no point-in-time recovery,
# because nothing here is worth keeping for longer than a few days.

resource "aws_dynamodb_table" "connections" {
  name         = "kk-connections"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "connectionId"

  attribute {
    name = "connectionId"
    type = "S"
  }

  attribute {
    name = "carriagewayId"
    type = "S"
  }

  attribute {
    name = "segment"
    type = "N"
  }

  # "Which phones are on this carriageway, in these 500 m segments?"
  global_secondary_index {
    name               = "bySegment"
    projection_type    = "INCLUDE"
    non_key_attributes = ["role", "lastChainage", "updatedAt"]

    key_schema {
      attribute_name = "carriagewayId"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "segment"
      key_type       = "RANGE"
    }
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

resource "aws_dynamodb_table" "reports" {
  name         = "kk-reports"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk" # carriagewayId#bucket300
  range_key    = "sk" # ts#deviceId

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# Also holds the hourly counters, under carriagewayId = "STATS" (SPEC.md §15).
resource "aws_dynamodb_table" "hazards" {
  name         = "kk-hazards"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "carriagewayId"
  range_key    = "hazardId"

  attribute {
    name = "carriagewayId"
    type = "S"
  }

  attribute {
    name = "hazardId"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}
