---
generated: true
---

# AssuranceEnvironmentConnection


## Resource

```text
AssuranceEnvironmentConnection
```

## Properties


- `CreatedAt`: The time that the connection was created
- `EnvironmentARN`: The ARN of the environment the connection belongs to
- `EnvironmentName`: The name of the environment the connection belongs to
- `GitHubAccount`: The GitHub account of a GitHub connection
- `ID`: The ID of a GitHub or SharePoint connection
- `SharePointTenantID`: The Entra tenant ID of a SharePoint connection
- `SourceURI`: The Amazon S3 URI of an S3 connection
- `Status`: The lifecycle status of the connection
- `Type`: The connection provider (s3, github or sharepoint)

!!! note - Using Properties
    Properties are what [Filters](../config-filtering.md) are written against in your configuration. You use the property
    names to write filters for what you want to **keep** and omit from the nuke process.

### String Property

The string representation of a resource is generally the value of the Name, ID or ARN field of the resource. Not all
resources support properties. To write a filter against the string representation, simply omit the `property` field in
the filter.

The string value is always what is used in the output of the log format when a resource is identified.

