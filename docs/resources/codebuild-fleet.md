---
generated: true
---

# CodeBuildFleet

AWS CodeBuild compute fleets provide reserved capacity for builds. AWS Nuke skips fleets in
`DELETING` or `PENDING_DELETION` and requests deletion by ARN for other fleets.

## Resource

```text
CodeBuildFleet
```

### Alternative Resource

!!! warning - Cloud Control API - Alternative Resource
    When using the [Cloud Control alternative](../config-cloud-control.md), check which properties
    are available before applying filters. They can differ from the properties listed below.

```text
AWS::CodeBuild::Fleet
```

## Properties

Use these [filter properties](../config-filtering.md) to select fleets to keep.

| Property | Description |
| --- | --- |
| `ARN` | The ARN of the compute fleet |
| `BaseCapacity` | The initial number of machines allocated to the fleet |
| `ComputeType` | The compute type used for builds |
| `Created` | The time the fleet was created |
| `EnvironmentType` | The build environment type |
| `LastModified` | The time the fleet was last modified |
| `Name` | The name of the compute fleet |
| `Status` | The current status of the compute fleet |
| `tag:<key>` | The value of a fleet tag, such as `tag:Environment` |

### String Property

Filters that omit `property` match the fleet name. If CodeBuild omits the name, AWS Nuke uses the fleet ARN.
