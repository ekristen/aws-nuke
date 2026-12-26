---
generated: true
---

# AutoScalingGroup


## Resource

```text
AutoScalingGroup
```

## Properties


- `CreatedTime`: The time the Auto Scaling group was created.
- `DeletionProtection`: The deletion protection mode of the Auto Scaling group.
- `Name`: The name of the Auto Scaling group.
- `tag:<key>`: The value of a group tag, for example `tag:Environment`.

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

## Settings

- `DisableDeletionProtection`


### DisableDeletionProtection

By default, aws-nuke leaves group deletion protection unchanged. Set this option to `true` to clear
`prevent-force-deletion` or `prevent-all-deletion` before force-deleting a group. This requires
`autoscaling:UpdateAutoScalingGroup` permission. Groups with no protection skip the update.

```yaml
settings:
  AutoScalingGroup:
    DisableDeletionProtection: true
```
