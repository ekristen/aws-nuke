package resources

import (
	"context"

	"github.com/aws/aws-sdk-go/aws"         //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/rds" //nolint:staticcheck

	liberror "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	libsettings "github.com/ekristen/libnuke/pkg/settings"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/awsutil"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	RDSDBClusterResource = "RDSDBCluster"
	rdsClusterStopped    = "stopped"
	rdsClusterStarting   = "starting"
	rdsClusterAvailable  = "available"
)

func init() {
	registry.Register(&registry.Registration{
		Name:     RDSDBClusterResource,
		Scope:    nuke.Account,
		Resource: &RDSDBCluster{},
		Lister:   &RDSDBClusterLister{},
		Settings: []string{
			"StartClusterToDelete",
		},
		DeprecatedAliases: []string{
			"RDSCluster",
		},
	})
}

type RDSDBClusterLister struct{}

func (l *RDSDBClusterLister) List(_ context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	svc := rds.New(opts.Session)

	params := &rds.DescribeDBClustersInput{}
	resp, err := svc.DescribeDBClusters(params)
	if err != nil {
		return nil, err
	}

	resources := make([]resource.Resource, 0)
	for _, instance := range resp.DBClusters {
		tags, err := svc.ListTagsForResource(&rds.ListTagsForResourceInput{
			ResourceName: instance.DBClusterArn,
		})

		if err != nil {
			continue
		}

		resources = append(resources, &RDSDBCluster{
			svc:                svc,
			id:                 *instance.DBClusterIdentifier,
			deletionProtection: aws.BoolValue(instance.DeletionProtection),
			tags:               tags.TagList,
		})
	}

	return resources, nil
}

type RDSDBCluster struct {
	svc                *rds.RDS
	id                 string
	deletionProtection bool
	tags               []*rds.Tag
	settings           *libsettings.Setting
	waitingForStart    bool
}

func (i *RDSDBCluster) Settings(setting *libsettings.Setting) {
	i.settings = setting
}

func (i *RDSDBCluster) startClusterToDelete() bool {
	return i.settings != nil && i.settings.GetBool("StartClusterToDelete")
}

func (i *RDSDBCluster) Remove(ctx context.Context) error {
	i.waitingForStart = false
	if i.startClusterToDelete() {
		status, err := i.getDBClusterStatus(ctx)
		if err != nil {
			return err
		}
		switch status {
		case rdsClusterStopped:
			_, err := i.svc.StartDBClusterWithContext(ctx, &rds.StartDBClusterInput{
				DBClusterIdentifier: &i.id,
			})
			i.waitingForStart = err == nil
			return ignoreDBClusterNotFound(err)
		case rdsClusterStarting:
			i.waitingForStart = true
			return nil
		case awsutil.StateDeleting, "":
			return nil
		}
	}

	return i.deleteDBCluster(ctx)
}

func (i *RDSDBCluster) deleteDBCluster(ctx context.Context) error {
	if i.deletionProtection {
		modifyParams := &rds.ModifyDBClusterInput{
			DBClusterIdentifier: &i.id,
			DeletionProtection:  aws.Bool(false),
		}
		_, err := i.svc.ModifyDBClusterWithContext(ctx, modifyParams)
		if err != nil {
			return ignoreDBClusterNotFound(err)
		}
	}

	params := &rds.DeleteDBClusterInput{
		DBClusterIdentifier: &i.id,
		SkipFinalSnapshot:   aws.Bool(true),
	}

	_, err := i.svc.DeleteDBClusterWithContext(ctx, params)
	return ignoreDBClusterNotFound(err)
}

func (i *RDSDBCluster) getDBClusterStatus(ctx context.Context) (string, error) {
	resp, err := i.svc.DescribeDBClustersWithContext(ctx, &rds.DescribeDBClustersInput{
		DBClusterIdentifier: &i.id,
	})
	if err != nil {
		return "", ignoreDBClusterNotFound(err)
	}
	if len(resp.DBClusters) == 0 {
		return "", nil
	}

	return aws.StringValue(resp.DBClusters[0].Status), nil
}

func ignoreDBClusterNotFound(err error) error {
	if awsutil.IsAWSError(err, rds.ErrCodeDBClusterNotFoundFault) {
		return nil
	}
	return err
}

func (i *RDSDBCluster) HandleWait(ctx context.Context) error {
	if !i.startClusterToDelete() {
		return nil
	}

	status, err := i.getDBClusterStatus(ctx)
	if err != nil {
		return err
	}
	switch status {
	case "":
		i.waitingForStart = false
	case awsutil.StateDeleting:
		i.waitingForStart = false
		return liberror.ErrWaitResource("waiting for cluster to delete")
	case rdsClusterStarting:
		return liberror.ErrWaitResource("waiting for cluster to start")
	case rdsClusterAvailable:
		if i.waitingForStart {
			err := i.deleteDBCluster(ctx)
			i.waitingForStart = err != nil
			return err
		}
	}

	return nil
}

func (i *RDSDBCluster) String() string {
	return i.id
}

func (i *RDSDBCluster) Properties() types.Properties {
	properties := types.NewProperties()
	properties.Set("Identifier", i.id)
	properties.Set("Deletion Protection", i.deletionProtection)

	for _, tag := range i.tags {
		properties.SetTag(tag.Key, tag.Value)
	}

	return properties
}
