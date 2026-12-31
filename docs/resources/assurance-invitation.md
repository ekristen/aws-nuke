---
generated: true
---

# AssuranceInvitation


## Resource

```text
AssuranceInvitation
```

## Properties


- `EnvironmentARN`: The ARN of the environment that sent the invitation
- `EnvironmentName`: The name of the environment that sent the invitation
- `ExpiresAt`: The time that a pending invitation expires
- `InviteeAccountID`: The ID of the invited account
- `Status`: The lifecycle status of the invitation

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

